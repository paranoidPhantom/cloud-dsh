import { readFile, rename, writeFile } from 'node:fs/promises';

export const configDir = '/config';
export const allowlist = `${configDir}/allowed_ids`;
export const activeAllowlist = '/allowlist/allowed_ids';
const routeFile = '/routes/workspaces.yml';

export function parseIds(text: string): string[] {
  const ids = new Set<string>();
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const id = line.trim();
    if (!id || id.startsWith('#')) continue;
    if (!/^[1-9][0-9]{0,19}$/.test(id)) throw new Error(`Invalid Telegram ID in config/allowed_ids on line ${index + 1}`);
    ids.add(id); // Preserve file order: the first ID has admin access.
  }
  return [...ids];
}

export function routes(ids: string[], ready: Map<string, string>): object {
  if (ids.length === 0) return {};
  const routers: Record<string, object> = {};
  const services: Record<string, object> = {};
  const logsPath = '(Path(`/dozzle`) || PathPrefix(`/dozzle/`))';
  const adminPath = '(Path(`/admin`) || PathPrefix(`/admin/`))';
  if (ids.length) {
    routers.dozzle = {
      entryPoints: ['workspaces'], service: 'dozzle',
      rule: `Header(\`X-Forwarded-Email\`, \`${ids[0]}\`) && ${logsPath}`,
    };
    services.dozzle = { loadBalancer: { servers: [{ url: 'http://dozzle:8080' }] } };
    routers.admin = {
      entryPoints: ['workspaces'], service: 'dsh-admin',
      rule: `Header(\`X-Forwarded-Email\`, \`${ids[0]}\`) && ${adminPath}`,
    };
    services['dsh-admin'] = { loadBalancer: { servers: [{ url: 'http://dsh-admin:3082' }] } };
  }
  for (const uid of ids) {
    const identity = `Header(\`X-Forwarded-Email\`, \`${uid}\`)`;
    const root = 'Path(`/`) && Method(`GET`) && !QueryRegexp(`token`, `.*`)';
    routers[`wake-${uid}`] = {
      entryPoints: ['workspaces'], service: 'workspace-wake', priority: 1,
      rule: `${identity} && (${root} || Path(\`/_cloud-dsh/status\`))`,
    };
    const host = ready.get(uid);
    if (!host) continue;
    for (const [suffix, port] of [['', 3080], ['-root', 3082]] as const) {
      const service = `dsh-${uid}${suffix}`;
      routers[service] = {
        entryPoints: ['workspaces'], service, priority: suffix ? 3 : 2,
        rule: identity + (suffix ? ` && ${root}` : ` && !${logsPath} && !${adminPath} && !Path(\`/_cloud-dsh/status\`)`),
      };
      services[service] = { loadBalancer: { servers: [{ url: `http://${host}:${port}` }] } };
    }
  }
  if (ids.length) services['workspace-wake'] = { loadBalancer: { servers: [{ url: 'http://127.0.0.1:8082' }] } };
  return { http: { routers, services } };
}

export async function writeIfChanged(path: string, content: string): Promise<void> {
  try {
    if (await readFile(path, 'utf8') === content) return;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  // Traefik ignores the temporary .tmp file.
  const temp = `${path}.tmp`;
  await writeFile(temp, content);
  await rename(temp, path);
}

export function publishRoutes(ids: string[], ready: Map<string, string>): Promise<void> {
  return writeIfChanged(routeFile, JSON.stringify(routes(ids, ready)));
}
