import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Use the reference stack itself, replacing public TLS and external services only.
export function fixture() {
  const stack = Bun.YAML.parse(readFileSync(join(import.meta.dir, '../compose.yml'), 'utf8')) as any;
  const { services, configs } = stack;
  services.traefik.ports = ['127.0.0.1:9443:443'];
  services.traefik.command = services.traefik.command.filter((arg: string) => !arg.includes('certificatesresolvers'));
  configs.ingress.content = configs.ingress.content.replace('tls:\n        certResolver: le', 'tls: {}');
  configs.auth.content = configs.auth.content.replace('https://oauth.telegram.org', 'http://mock:9000');
  services.mock = {
    image: 'oven/bun:1.4.4', networks: ['edge', 'inference'],
    volumes: ['./mock.ts:/mock.ts:ro'], command: ['bun', '/mock.ts'],
  };
  services['auth-proxy'].depends_on.mock = { condition: 'service_started' };
  return stack;
}
