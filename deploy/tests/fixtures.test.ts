import { expect, test } from 'bun:test';
import { fixture } from './fixture';
import { mock } from './mock';

test('integration stack uses only local identity and upstream services with no public bindings or ACME', () => {
  const { services, configs } = fixture();
  expect(services.traefik.ports).toEqual(['127.0.0.1:9443:443']);
  expect(services.traefik.command.join(' ')).not.toContain('acme');
  expect(configs.ingress.content).not.toContain('certResolver');
  expect(configs.auth.content).toContain('http://mock:9000');
  expect(configs.auth.content).not.toContain('oauth.telegram.org');
  expect(services.mock.networks).toEqual(['edge', 'inference']);
});

test('mock upstream checks attribution, secret and alias translation before streaming usage', async () => {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: mock });
  try {
    const request = (model: string) => fetch(new URL('/v1/chat/completions', server.url), {
      method: 'POST', headers: { authorization: 'Bearer fixture', 'x-user': '123' },
      body: JSON.stringify({ model, stream: true }),
    });
    expect((await request('fast')).ok).toBe(false);
    const response = await request('mock/fast');
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(await response.text()).toContain('prompt_tokens');
  } finally {
    server.stop(true);
  }
});
