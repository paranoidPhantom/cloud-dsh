// One-workspace Docker Engine double. Keep inspection separate from list responses.
export function engine(root: string) {
  const socket = `${root}/docker.sock`;
  const networks: any[] = [];
  const created: any[] = [];
  let container: any;
  let attached = false;
  const services = ['controller', 'workspace-router', 'llm-proxy'].map(Id => ({ Id, Labels: {
    'com.docker.compose.project': 'test', 'com.docker.compose.service': Id,
  } }));
  const server = Bun.serve({ unix: socket, async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/v1\.\d+/, '');
    const body = req.body ? await req.json() as any : {};
    const ok = () => new Response(null, { status: 204 });
    if (path === '/containers/json') return Response.json(url.searchParams.get('all') ? container ? [container] : [] :
      services.filter(s => !api.routerDown || s.Id !== 'workspace-router'));
    if (path === '/networks') return Response.json(networks);
    if (path === '/networks/create') {
      networks.push({ ...body, Id: 'net' });
      return Response.json({ Id: 'net' });
    }
    if (path === '/networks/net/connect' && body.Container === 'workspace-router') { attached = true; return ok(); }
    if (path === '/networks/net/connect' && body.Container === 'llm-proxy') { api.aliases = body.EndpointConfig.Aliases; return ok(); }
    if (path === '/networks/net/disconnect') { attached = false; return ok(); }
    if (path === '/networks/net' && (!attached || api.routerDown) && !container) { networks.pop(); return ok(); }
    if (path.startsWith('/images/')) return Response.json({ Id: api.image });
    if (path === '/containers/controller/json') return Response.json({ Id: 'controller', Mounts:
      ['/users', '/runtime'].map(Destination => ({ Destination, Source: `/host${Destination}` })),
    });
    if (path === '/containers/workspace-router/json') return Response.json({ Id: 'workspace-router',
      NetworkSettings: { Networks: attached ? { private: { NetworkID: 'net' } } : {} },
    });
    if (path === '/containers/llm-proxy/json') return Response.json({ Id: 'llm-proxy',
      NetworkSettings: { Networks: api.aliases.length ? { private: { NetworkID: 'net' } } : {} },
    });
    if (path === '/containers/create' && !container) {
      created.push(body);
      container = { Id: 'ws', Image: api.image, Config: body, Labels: body.Labels, State: { Status: 'created' },
        NetworkSettings: { Networks: { [body.HostConfig.NetworkMode]: { NetworkID: 'net' } } } };
      return Response.json({ Id: 'ws' });
    }
    if (path === '/containers/ws/json') return Response.json(container);
    if (path === '/containers/ws/start' && attached && container.State.Status !== 'running') {
      api.starts++;
      container.State.Status = 'running';
      return ok();
    }
    if (path === '/containers/ws' && req.method === 'DELETE') { container = undefined; return ok(); }
    return new Response(path, { status: 400 });
  } });
  const api = { socket, networks, created, aliases: [] as string[], starts: 0, image: 'initial', routerDown: false, stop: () => server.stop(true),
    exit: () => { container.State.Status = 'exited'; }, running: () => container?.State.Status === 'running' };
  return api;
}
