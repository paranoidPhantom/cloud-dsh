import { publish } from './files';
import type { Settings } from './settings';

export class Routes {
  private candidates = new Map<string, string>();
  readonly direct = new Set<string>();
  readonly ready = new Set<string>();

  constructor(private config: Settings) {}

  clear(uid: string) {
    this.candidates.delete(uid);
    this.direct.delete(uid);
    this.ready.delete(uid);
  }

  restrict(allowed: Set<string> | null | undefined) {
    for (const uid of this.candidates.keys()) {
      if (allowed !== undefined && !allowed?.has(uid)) this.clear(uid);
    }
    this.publish();
  }

  candidate(uid: string, name: string) {
    this.candidates.set(uid, name);
  }

  publish() {
    const routers: Record<string, object> = {};
    const services: Record<string, object> = {};
    const route = (key: string, service: string, rule: string, priority: number) => {
      routers[key] = { entryPoints: ['workspaces'], service, rule, priority };
    };
    const target = (name: string, url: string) => {
      services[name] = { loadBalancer: { servers: [{ url }] } };
    };
    target('controller', this.config.controllerUrl);
    route('fallback', 'controller', 'PathPrefix(`/`)', 1);
    route('wake', 'controller', 'Path(`/_cloud-dsh/wake`)', 4);
    for (const [uid, name] of this.candidates) {
      const identity = `Header(\`${this.config.header}\`, \`${uid}\`)`;
      target(name, `http://${name}:3080`);
      route(`${name}-status`, name, `${identity} && Path(\`/_cloud-dsh/status\`)`, 3);
      if (this.direct.has(uid)) route(name, name, identity, 2);
    }
    publish(this.config.path('routes/workspaces.yml'), JSON.stringify({ http: { routers, services } }));
  }

  async probe(uid: string, path: 'status' | 'route-ready') {
    try {
      const res = await fetch(`${this.config.l2Url}/_cloud-dsh/${path}`, {
        headers: { [this.config.header]: uid }, redirect: 'manual', signal: AbortSignal.timeout(2000),
      });
      await res.body?.cancel();
      return res.status === 200;
    } catch {
      return false;
    }
  }
}
