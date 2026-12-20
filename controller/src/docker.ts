import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { issueToken, loadOrCreateKey } from '../../shared/token';
import { isUid } from '../../shared/identity';
import type { Settings } from './settings';

type Resource = { Id: string; Labels: Record<string, string> };
type Network = Resource & { Name: string };
type Container = {
  Id: string;
  Image: string;
  State: { Status: string };
  Mounts: { Destination: string; Source: string }[];
  NetworkSettings: { Networks: Record<string, { NetworkID: string }> };
};
const project = 'cloud-dsh.project';
const user = 'cloud-dsh.user';
const kind = 'cloud-dsh.kind';
const spec = 'cloud-dsh.spec';
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const filters = (data: object) => encodeURIComponent(JSON.stringify(data));

function managed<T extends Resource>(items: T[], type: string, name: string) {
  const result = new Map<string, T>();
  for (const item of items) {
    const uid = item.Labels[user];
    if (isUid(uid) && item.Labels[project] === name && item.Labels[kind] === type) result.set(uid, item);
  }
  return result;
}

export class Docker {
  private key?: Buffer;
  constructor(private config: Settings) {
    if (config.proxy) this.key = loadOrCreateKey(config.keyPath);
  }

  private async request(method: string, path: string, body?: object) {
    const res = await fetch(`http://localhost/v1.44${path}`, {
      unix: this.config.socket, method, redirect: 'error',
      signal: path.startsWith('/events?') ? undefined : AbortSignal.timeout(10000),
      headers: body && { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`Docker ${method} ${path}: ${res.status}`);
    }
    return res;
  }

  private async api<T>(method: string, path: string, body?: object): Promise<T> {
    const text = await (await this.request(method, path, body)).text();
    return text ? JSON.parse(text) : undefined;
  }

  async watch(changed: () => void) {
    const query = filters({ type: ['container'], event: ['start', 'die', 'destroy'],
      label: [`${project}=${this.config.project}`, `${kind}=workspace`] });
    for (;;) {
      try {
        const stream = await this.request('GET', `/events?filters=${query}`);
        for await (const _ of stream.body!) changed();
      } catch (error) {
        console.error('Docker event stream interrupted', error);
      }
      await Bun.sleep(1000);
    }
  }

  inspect(id: string) {
    return this.api<Container>('GET', `/containers/${id}/json`);
  }

  async inventory() {
    const name = this.config.project;
    const managedFilter = filters({ label: [`${project}=${name}`] });
    const composeFilter = filters({ label: [`com.docker.compose.project=${name}`] });
    const [containers, networks, services] = await Promise.all([
      this.api<Resource[]>('GET', `/containers/json?all=1&filters=${managedFilter}`),
      this.api<Network[]>('GET', `/networks?filters=${managedFilter}`),
      this.api<Resource[]>('GET', `/containers/json?filters=${composeFilter}`),
    ]);
    const service = async (serviceName: string) => {
      const matches = services.filter(s => s.Labels['com.docker.compose.service'] === serviceName);
      if (matches.length !== 1) throw new Error(`Expected one running service: ${serviceName}`);
      return this.inspect(matches[0].Id);
    };
    const [self, router, proxy] = await Promise.all([
      service(this.config.service), service(this.config.router).catch(() => undefined),
      this.config.proxy ? service(this.config.proxy).catch(() => undefined) : undefined,
    ]);
    return { self, router, proxy, containers: managed(containers, 'workspace', name), networks: managed(networks, 'network', name) };
  }

  private attached(peer: Container, network: Network) {
    return Object.values(peer.NetworkSettings.Networks).some(n => n.NetworkID === network.Id);
  }

  async connect({ router, proxy }: Inventory, network: Network) {
    if (router && !this.attached(router, network)) {
      await this.api('POST', `/networks/${network.Id}/connect`, { Container: router.Id });
    }
    if (proxy && !this.attached(proxy, network)) {
      await this.api('POST', `/networks/${network.Id}/connect`, {
        Container: proxy.Id, EndpointConfig: { Aliases: ['llm-proxy'] },
      }).catch(() => console.error('Cannot connect optional proxy to', network.Name));
    }
  }

  async revoke(inventory: Inventory, uid: string) {
    const container = inventory.containers.get(uid);
    if (container) await this.api('DELETE', `/containers/${container.Id}?force=1`);
    const network = inventory.networks.get(uid);
    if (!network) return;
    for (const peer of [inventory.router, inventory.proxy]) {
      if (peer && this.attached(peer, network)) {
        await this.api('POST', `/networks/${network.Id}/disconnect`, { Container: peer.Id });
      }
    }
    await this.api('DELETE', `/networks/${network.Id}`);
  }

  name(uid: string) {
    // Docker DNS folds case. Keep distinct UIDs distinct on the multihomed router.
    return `dsh-${digest(`${this.config.project}:${uid}`).slice(0, 40)}`;
  }

  async start(inventory: Inventory, uid: string, current?: Container) {
    const name = this.name(uid);
    const labels = { [project]: this.config.project, [user]: uid };
    const image = await this.api<{ Id: string }>('GET', `/images/${encodeURIComponent(this.config.image)}/json`);
    let network = inventory.networks.get(uid);
    if (!network) {
      const Labels = { ...labels, [kind]: 'network' };
      const { Id } = await this.api<{ Id: string }>('POST', '/networks/create', { Name: name, Driver: 'bridge', Labels });
      network = { Id, Name: name, Labels };
    }
    await this.connect(inventory, network);
    const mount = (root: string, dir: string, Target: string, ReadOnly = false) => {
      const source = inventory.self.Mounts.find(m => m.Destination === root)?.Source;
      if (!source) throw new Error(`Missing controller mount: ${root}`);
      return { Type: 'bind', Source: join(source, uid, dir), Target, ReadOnly };
    };
    const Env = [`DSH_PUBLIC_URL=${this.config.publicUrl}`];
    if (this.key) Env.push(`CLOUD_DSH_LLM_TOKEN=${issueToken(this.key, uid)}`, 'CLOUD_DSH_LLM_URL=http://llm-proxy:8080');
    const body = {
      Image: image.Id, Env,
      HostConfig: {
        NetworkMode: network.Name,
        Mounts: [
          mount('/users', 'workspace', '/home/node'), mount('/users', 'dsh-config', '/dsh-home'),
          mount('/users', 'cache', '/core-cache'), mount('/runtime', 'inputs', '/etc/cloud-dsh', true),
          mount('/runtime', 'reports', '/run/cloud-dsh'),
        ],
      },
    };
    const signature = digest(JSON.stringify([network.Id, body]));
    let id = current?.Id;
    if (id && inventory.containers.get(uid)?.Labels[spec] !== signature) {
      await this.api('DELETE', `/containers/${id}`);
      id = undefined;
    }
    if (!id) {
      ({ Id: id } = await this.api<{ Id: string }>('POST', `/containers/create?name=${name}`, {
        ...body, Labels: { ...labels, [kind]: 'workspace', [spec]: signature },
      }));
    }
    await this.api('POST', `/containers/${id}/start`);
  }
}

export type Inventory = Awaited<ReturnType<Docker['inventory']>>;
