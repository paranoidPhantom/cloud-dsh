import { expect, test } from 'bun:test';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('the independently built panel shares only the auth proxy network and config directory', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cloud-dsh-product-')));
  try {
    for (const name of ['deploy/compose.yml', '_product/compose.yml', '_product/proxy.compose.yml']) {
      mkdirSync(join(dir, name.split('/')[0]), { recursive: true });
      copyFileSync(join(import.meta.dir, '..', name), join(dir, name));
    }
    function render(project: string, overlay = false) {
      const files = overlay ? ['-f', 'compose.yml', '-f', '../_product/proxy.compose.yml'] : [];
      const result = Bun.spawnSync(['docker', 'compose', ...files, 'config', '--format', 'json'], {
        cwd: join(dir, project),
        env: {
          PATH: process.env.PATH, HOME: process.env.HOME, PUBLIC_HOST: 'dsh.example.test',
          ADMIN_NETWORK: 'private-test', IDENTITY_HEADER: 'X-Verified-ID',
          ...(project === 'deploy' ? {
            COMPOSE_PROJECT_NAME: 'core-test', IMAGE_TAG: 'candidate', ACME_EMAIL: 'test@example.test',
            TELEGRAM_CLIENT_ID: '123', TELEGRAM_CLIENT_SECRET: 'mock', COOKIE_SECRET: 'mock',
          } : {}),
        },
      });
      if (result.exitCode) throw Error(result.stderr.toString());
      return JSON.parse(result.stdout.toString());
    }
    const product = render('_product');
    const base = render('deploy');
    const core = render('deploy', true);
    expect(product.name).not.toBe(core.name);
    expect(Object.keys(product.services)).toEqual(['admin']);
    expect(base.services.admin).toBeUndefined();
    expect(core.services.admin).toBeUndefined();
    const admin = product.services.admin;
    expect(admin.build.context).toBe(join(dir, '_product'));
    expect(admin.image).toBeUndefined();
    expect(admin.ports).toBeUndefined();
    expect(admin.volumes).toHaveLength(3);
    expect(admin.volumes[0].target).toBe('/config');
    expect(admin.volumes[0].source).toBe(core.services['auth-proxy'].volumes.find((v: { target: string }) => v.target === '/config').source);
    expect(admin.volumes[1]).toMatchObject({ type: 'volume', source: 'mcp-oauth', target: '/data' });
    expect(admin.environment).toEqual({ CONFIG_DIR: '/config', ADMIN_ORIGIN: 'https://dsh.example.test', IDENTITY_HEADER: 'X-Verified-ID', MCP_OAUTH_DATABASE: '/data/oauth.sqlite', ADMIN_BROWSER_TEMPLATES: '/templates' });
    const templateMount = (consumer: string) => ({
      type: 'bind', source: join(dir, '_product/browser-pages/dist', consumer), target: '/templates',
      read_only: true, bind: { create_host_path: false },
    });
    expect(admin.volumes[2]).toMatchObject(templateMount('admin'));
    expect(core.services['auth-proxy'].volumes.filter((v: { target: string }) => v.target === '/templates'))
      .toEqual([templateMount('auth')]);
    expect(core.services.controller.volumes.find((v: { target: string }) => v.target === '/templates'))
      .toMatchObject(templateMount('controller'));
    expect(core.services.controller.environment.WAKE_TEMPLATE).toBe('/templates/waking.html');
    expect(base.services.controller.environment.WAKE_TEMPLATE).toBeUndefined();
    expect(base.services.controller.volumes.some((v: { target: string }) => v.target === '/templates')).toBe(false);
    expect(base.services['auth-proxy'].volumes.find((v: { target: string }) => v.target === '/templates').source).toBe(join(dir, 'deploy/auth'));
    expect(Object.keys(admin.networks)).toEqual(['administration']);
    expect(product.networks.administration).toMatchObject({ name: 'private-test', external: true });
    expect(core.networks.administration).toEqual(product.networks.administration);
    expect(Object.keys(core.services).filter(name => 'administration' in core.services[name].networks)).toEqual(['auth-proxy']);
    expect(Object.keys(core.services['auth-proxy'].networks).sort()).toEqual(['administration', 'edge', 'transit']);

    const auth = Bun.YAML.parse(core.configs.auth.content) as any;
    const routes = auth.upstreamConfig.upstreams.splice(1);
    expect(routes.slice(0, 2).map((route: { path: string; uri: string }) => [route.path, route.uri]))
      .toEqual([['/admin/', 'http://admin:3000'], ['/admin', 'http://admin:3000']]);
    expect(routes.slice(2).map((route: { id: string; rewriteTarget: string }) => [route.id, route.rewriteTarget])).toEqual([
      ['admin-mcp', '/admin/api/mcp/'],
      ['admin-mcp-resource-metadata', '/admin/api/mcp/resource-metadata/'],
      ['admin-mcp-authorization-metadata', '/admin/oauth/server-metadata/'],
      // Compose config escapes literal dollars in its rendered output.
      ['admin-mcp-oauth', '$$1/'],
    ]);
    expect(routes[2].path).toBe('^/api/mcp\\z');
    const skip = core.services['auth-proxy'].environment.OAUTH2_PROXY_SKIP_AUTH_ROUTES.split(',').map((pattern: string) => new RegExp(pattern.replace(/\\z$/, '$')));
    for (const path of ['/api/mcp', '/.well-known/oauth-protected-resource/api/mcp', '/.well-known/oauth-authorization-server', '/admin/oauth/token', '/admin/oauth/register']) {
      expect(skip.some((pattern: RegExp) => pattern.test(path))).toBe(true);
    }
    for (const path of ['/api/mcp/', '/admin/api/', '/admin/api/mcp/connections/', '/admin/oauth/authorize', '/admin/oauth/consent/abc', '/workspace']) {
      expect(skip.some((pattern: RegExp) => pattern.test(path))).toBe(false);
    }
    expect(auth).toEqual(Bun.YAML.parse(base.configs.auth.content));
    expect(auth.injectRequestHeaders[0].name).toBe(admin.environment.IDENTITY_HEADER);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
