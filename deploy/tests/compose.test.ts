import { expect, test } from 'bun:test';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture } from './fixture';

// Render in a clean directory, never against operator credentials or overrides.
function render(profile = false, header?: string, local = false) {
  const cwd = mkdtempSync(join(tmpdir(), 'cloud-dsh-compose-'));
  try {
    if (local) writeFileSync(join(cwd, 'compose.yml'), JSON.stringify(fixture()));
    else copyFileSync(join(import.meta.dir, '../compose.yml'), join(cwd, 'compose.yml'));
    writeFileSync(join(cwd, 'llm-proxy.env'), 'GATEWAY_API_KEY=mock-upstream-secret\n');
    const result = Bun.spawnSync(['docker', 'compose', '-f', 'compose.yml', 'config', '--format', 'json'], {
      cwd, env: {
        PATH: process.env.PATH, HOME: process.env.HOME,
        COMPOSE_PROJECT_NAME: 'reference-test', COMPOSE_PROFILES: profile ? 'llm-proxy' : '',
        PUBLIC_HOST: 'dsh.example.test', ACME_EMAIL: 'admin@example.test',
        TELEGRAM_CLIENT_ID: '123', TELEGRAM_CLIENT_SECRET: 'mock-oidc-secret',
        COOKIE_SECRET: 'mock-cookie-secret', IMAGE_TAG: 'sha-abc',
        ...(header ? { IDENTITY_HEADER: header } : {}),
      },
    });
    if (result.exitCode) throw Error(result.stderr.toString());
    return JSON.parse(result.stdout.toString());
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test('the isolated CI stack renders with and without the proxy', () => {
  for (const profile of [false, true]) {
    const { services } = render(profile, undefined, true);
    expect(services.traefik.ports[0].host_ip).toBe('127.0.0.1');
    expect(services.controller.environment.LLM_PROXY_SERVICE).toBe(profile ? 'llm-proxy' : '');
    expect(!!services['llm-proxy']).toBe(profile);
  }
});

test('default stack has one public ingress, private transit and no managed inference', () => {
  const { services, networks } = render();
  expect(services['llm-proxy']).toBeUndefined();
  expect(networks.transit.internal).toBe(true);
  for (const [name, service] of Object.entries<any>(services)) {
    expect(service.build).toBeUndefined();
    expect(service.network_mode).toBeUndefined();
    expect(service.ports?.length ?? 0).toBe(name === 'traefik' ? 2 : 0);
    expect(service.volumes?.some((v: any) => v.source === '/var/run/docker.sock') ?? false).toBe(name === 'controller');
  }
  const router = services['workspace-router'];
  expect(Object.keys(router.networks)).toEqual(['transit']);
  expect(Object.keys(services.controller.networks)).toEqual(['transit']);
  const address = router.networks.transit.ipv4_address;
  expect(address).toBeTruthy();
  expect(router.command.filter((arg: string) => arg.startsWith('--entrypoints.')))
    .toEqual([`--entrypoints.workspaces.address=${address}:8081`]);
  expect(router.volumes.find((v: any) => v.source.endsWith('/routes')).read_only).toBe(true);
});

test('custom identity header is replaced with the verified Telegram claim at auth and matched by controller', () => {
  for (const header of [undefined, 'X-Verified-Identity']) {
    const { services, configs } = render(false, header);
    const auth = Bun.YAML.parse(configs.auth.content) as any;
    expect(auth.providers[0].oidcConfig.emailClaim).toBe('id');
    expect(auth.injectRequestHeaders).toEqual([{
      name: header ?? 'X-Forwarded-Email', preserveRequestValue: false, values: [{ claim: 'email' }],
    }]);
    expect(services.controller.environment.IDENTITY_HEADER).toBe(auth.injectRequestHeaders[0].name);
    expect(services.admin.environment.IDENTITY_HEADER).toBe(auth.injectRequestHeaders[0].name);
    expect(auth.upstreamConfig.upstreams.slice(1).map((route: any) => [route.path, route.uri]))
      .toEqual([['/admin/', 'http://admin:3000'], ['/admin', 'http://admin:3000']]);
    expect(auth.upstreamConfig.upstreams[0]).toMatchObject({
      uri: 'http://workspace-router:8081', proxyWebSockets: true, passHostHeader: true,
    });
  }
});

test('only the auth proxy shares the admin network; the panel has config, not proxy credentials', () => {
  const { services, networks } = render(true);
  expect(networks.administration.internal).toBe(true);
  expect(Object.keys(services).filter(name => 'administration' in services[name].networks).sort()).toEqual(['admin', 'auth-proxy']);
  expect(Object.keys(services.admin.networks)).toEqual(['administration']);
  expect(services.admin.image).toBe('ghcr.io/paranoidphantom/cloud-dsh-admin:sha-abc');
  expect(services.admin.environment).toEqual({
    ADMIN_ORIGIN: 'https://dsh.example.test', CONFIG_DIR: '/config', IDENTITY_HEADER: 'X-Forwarded-Email',
  });
  expect(services.admin.volumes.map((volume: any) => volume.target)).toEqual(['/config']);
});

test('coordinated private images and least-privilege mounts with proxy enabled', () => {
  const { services } = render(true);
  const proxy = services['llm-proxy'];
  expect(proxy.environment.GATEWAY_API_KEY).toBe('mock-upstream-secret');
  expect(proxy.networks.transit).toBeUndefined();
  const image = (component: string) => `ghcr.io/paranoidphantom/cloud-dsh-${component}:sha-abc`;
  expect(services.controller.environment.WORKSPACE_IMAGE).toBe(image('workspace'));
  for (const name of ['controller', 'llm-proxy']) {
    const service = services[name];
    expect(service.image).toBe(image(name));
    expect(service.platform).toBe('linux/amd64');
    expect(service.ports).toBeUndefined();
    expect(service.environment[name === 'controller' ? 'REGISTRY_PATH' : 'ALLOWED_IDS_PATH']).toBe('/config/allowed_ids');
    expect(service.environment.KEY_PATH).toBe('/secrets/workspace.key');
    expect(JSON.stringify(service)).not.toContain('mock-oidc-secret');
    expect(JSON.stringify(service)).not.toContain('mock-cookie-secret');
    const mounts = service.volumes;
    expect(mounts.find((v: any) => v.target === '/config').read_only).toBe(true);
    const other = name === 'controller' ? 'llm-proxy' : 'controller';
    expect(mounts.some((v: any) => v.target === `/config/${other}` && v.type === 'tmpfs')).toBe(true);
  }
  expect(JSON.stringify(services.controller)).not.toContain('mock-upstream-secret');
  expect(proxy.volumes.filter((v: any) => v.type === 'bind' && !v.read_only).map((v: any) => v.target))
    .toEqual(['/config/llm-proxy']);
});
