import { request, type IncomingMessage } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

export const projectLabel = 'cloud-dsh.project';
export const userLabel = 'cloud-dsh.user';
export const kindLabel = 'cloud-dsh.kind';
const composeProject = 'com.docker.compose.project';
const composeService = 'com.docker.compose.service';

type Resource = { Id: string; Labels: Record<string, string> };
export type Network = Resource & { Name: string };
export type Container = {
  Id: string;
  Image: string;
  State: { Status: string; Health?: { Status: string } };
  Mounts: { Destination: string; Source: string }[];
  NetworkSettings: { Networks: Record<string, { NetworkID: string }> };
};

function api<T>(method: string, path: string, body?: object, timeout = 10_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request({
      socketPath: '/var/run/docker.sock', method, path: `/v1.44${path}`,
      signal: AbortSignal.timeout(timeout),
      headers: data === undefined ? undefined : {
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data),
      },
    }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('error', reject);
      res.on('end', () => {
        try {
          const result = text ? JSON.parse(text) : undefined;
          if (res.statusCode! >= 400) {
            reject(new Error(`Docker ${method} ${path}: ${result?.message ?? res.statusCode}`));
          } else {
            resolve(result as T);
          }
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.end(data);
  });
}

function labelsFilter(label: string, value: string): string {
  return encodeURIComponent(JSON.stringify({ label: [`${label}=${value}`] }));
}

export async function watchWorkspaceHealth(project: string, onChange: () => void, signal: AbortSignal): Promise<void> {
  const filters = encodeURIComponent(JSON.stringify({
    type: ['container'], event: ['health_status'],
    label: [`${projectLabel}=${project}`, `${kindLabel}=workspace`],
  }));
  while (!signal.aborted) {
    try {
      const response = await new Promise<IncomingMessage>((resolve, reject) => {
        const req = request({ socketPath: '/var/run/docker.sock', path: `/v1.44/events?filters=${filters}`, signal }, resolve);
        req.on('error', reject);
        req.end();
      });
      if (response.statusCode !== 200) {
        response.destroy();
        throw new Error(`Docker event stream: HTTP ${response.statusCode}`);
      }
      response.setEncoding('utf8');
      let buffer = '';
      for await (const chunk of response) {
        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop()!;
        for (const line of lines) {
          if (!line) continue;
          const { Action } = JSON.parse(line);
          if (Action === 'health_status: healthy' || Action === 'health_status: unhealthy') onChange();
        }
      }
    } catch (err) {
      if (!signal.aborted) console.error('Workspace health event stream interrupted:', err);
    }
    if (!signal.aborted) await delay(1000, undefined, { signal }).catch(() => {});
  }
}

export async function composeContainer(project: string, service: string): Promise<Container> {
  const containers = await api<Resource[]>('GET', `/containers/json?filters=${labelsFilter(composeProject, project)}`);
  const matches = containers.filter(item => item.Labels[composeService] === service);
  if (matches.length !== 1) throw new Error(`Expected one running Compose service: ${service}`);
  return inspect(matches[0].Id);
}

export function inspect(id: string): Promise<Container> {
  return api('GET', `/containers/${id}/json`);
}

export function imageId(name: string): Promise<string> {
  return api<{ Id: string }>('GET', `/images/${encodeURIComponent(name)}/json`).then(image => image.Id);
}

export function managedContainers(project: string): Promise<Resource[]> {
  return api('GET', `/containers/json?all=1&filters=${labelsFilter(projectLabel, project)}`);
}

export function managedNetworks(project: string): Promise<Network[]> {
  return api('GET', `/networks?filters=${labelsFilter(projectLabel, project)}`);
}

export async function createNetwork(name: string, labels: Record<string, string>): Promise<Network> {
  const result = await api<{ Id: string }>('POST', '/networks/create', { Name: name, Driver: 'bridge', Labels: labels });
  return { Id: result.Id, Name: name, Labels: labels };
}

export function connect(network: Network, id: string): Promise<void> {
  return api('POST', `/networks/${network.Id}/connect`, { Container: id });
}

export function disconnect(network: Network, id: string): Promise<void> {
  return api('POST', `/networks/${network.Id}/disconnect`, { Container: id });
}

export function removeNetwork(network: Network): Promise<void> {
  return api('DELETE', `/networks/${network.Id}`);
}

export function createContainer(name: string, config: object): Promise<{ Id: string }> {
  const query = name ? `?name=${encodeURIComponent(name)}` : '';
  return api('POST', `/containers/create${query}`, config);
}

export function start(id: string): Promise<void> {
  return api('POST', `/containers/${id}/start`);
}

export function stop(id: string): Promise<void> {
  return api('POST', `/containers/${id}/stop?t=5`);
}

export function kill(id: string): Promise<void> {
  return api('POST', `/containers/${id}/kill`);
}

export function remove(id: string, force = false): Promise<void> {
  return api('DELETE', `/containers/${id}?force=${force ? 1 : 0}`);
}

const awakeReasons = [
  'not-ready', 'draining', 'active-request', 'recent-startup', 'recent-turn', 'recent-job',
  'recent-navigation', 'recent-rpc', 'recent-browser-input', 'running-turn', 'queued-input', 'active-job', 'open-terminal',
  'active-schedule', 'unknown-schedule',
] as const;
const reasonExitCode = 64;

// Return only fixed exit codes; do not attach or log output from the workspace.
const idleProbe = `
  import { request } from 'node:http';

  process.exitCode = 1;
  try {
    const response = await new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: 3083, path: '/idle/claim',
        method: 'POST', signal: AbortSignal.timeout(2000) }, resolve);
      req.on('error', reject);
      req.end();
    });
    if (response.statusCode === 204) process.exitCode = 0;
    if (response.statusCode === 409) {
      const index = ${JSON.stringify(awakeReasons)}.indexOf(response.headers['x-workspace-activity']);
      if (index !== -1) process.exitCode = ${reasonExitCode} + index;
    }
    response.destroy();
  } catch {
    process.exitCode = 1;
  }
`;

export async function claimIdle(id: string) {
  const { Id } = await api<{ Id: string }>('POST', `/containers/${id}/exec`, {
    User: '1000:1000',
    Cmd: ['/usr/local/bin/node', '--input-type=module', '--eval', idleProbe],
    Env: ['NODE_OPTIONS='],
  });
  await api('POST', `/exec/${Id}/start`, { Detach: false, Tty: false }, 3500);
  // Docker can close the exec stream before it records the exit status.
  const deadline = performance.now() + 2500;
  while (true) {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining <= 0) return 'probe-incomplete';
    const result = await api<{ Running: boolean; ExitCode: number | null }>(
      'GET', `/exec/${Id}/json`, undefined, remaining,
    );
    if (result.Running === false && typeof result.ExitCode === 'number') {
      if (result.ExitCode === 0) return 'idle';
      return awakeReasons[result.ExitCode - reasonExitCode] ?? 'probe-failed';
    }
    await delay(Math.min(100, Math.max(0, deadline - performance.now())));
  }
}

export async function wait(id: string): Promise<number> {
  const result = await api<{ StatusCode: number }>('POST', `/containers/${id}/wait?condition=not-running`, undefined, 45_000);
  return result.StatusCode;
}
