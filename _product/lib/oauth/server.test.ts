import { expect, test } from 'bun:test';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOAuthServer } from './server';

const origin = 'https://dsh.example.test';
const resource = `${origin}/api/mcp`;
const callback = 'https://claude.example.test/callback';
const prefix = '/admin/oauth';

test('Telegram-backed consent issues scoped tokens, rotates refresh tokens, and supports revocation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'admin-oauth-test-'));
  const registry = join(dir, 'allowed_ids');
  writeFileSync(registry, '123\n456\n');
  const previous = process.env.CONFIG_DIR;
  process.env.CONFIG_DIR = dir;
  const database = join(dir, 'oauth.sqlite');
  let server = createOAuthServer(origin, database);
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    let url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const cookies = new Map<string, string>();
    async function request(path: string, options: RequestInit = {}, uid?: string) {
      const headers = new Headers(options.headers);
      if (uid) {
        headers.set(process.env.IDENTITY_HEADER || 'X-Forwarded-Email', uid);
        headers.set('Cookie', [...cookies.values()].join('; '));
      }
      const response = await fetch(url + path, { ...options, headers, redirect: 'manual' });
      for (const header of response.headers.getSetCookie()) {
        const cookie = header.split(';')[0];
        cookies.set(cookie.split('=')[0], cookie);
      }
      return response;
    }
    const metadata = await (await request('/.well-known/oauth-authorization-server')).json();
    expect(metadata.issuer).toBe(origin);
    expect(metadata.authorization_endpoint).toBe(origin + prefix + '/authorize');
    expect(metadata.code_challenge_methods_supported).toEqual(['S256']);
    expect(metadata.registration_endpoint).toBe(origin + prefix + '/register');
    expect(metadata.scopes_supported).toEqual(['admin:read', 'admin:users', 'admin:inference']);
    expect(metadata.client_id_metadata_document_supported).toBeUndefined();

    async function register(redirectUri: string, application_type = 'web', scope?: string) {
      return request(prefix + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        client_name: '<Demo>', redirect_uris: [redirectUri], application_type, scope,
        grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none',
      }) });
    }
    expect((await register('http://non-loopback.test/callback')).status).toBe(400);
    const registration = await register(callback, 'web', metadata.scopes_supported.join(' '));
    expect(registration.status).toBe(201);
    const { client_id } = await registration.json();
    const verifier = randomBytes(32).toString('base64url');
    const auth = new URLSearchParams({ client_id, redirect_uri: callback, resource, response_type: 'code', state: 'test-state',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
      scope: 'admin:read admin:users admin:inference',
    });
    const next = (response: Response) => new URL(response.headers.get('location')!, origin);
    const authorize = (params = auth, uid = '123') => request(`${prefix}/authorize?${params}`, {}, uid);
    const denied = await authorize(auth, '456');
    expect(denied.status).toBe(403);
    expect(denied.headers.get('content-type')).toContain('text/html');
    expect(await denied.text()).toContain('Administrator access required.');
    const invalidRedirect = new URLSearchParams(auth);
    invalidRedirect.set('redirect_uri', callback + '/other');
    const invalidCallback = await authorize(invalidRedirect);
    expect(invalidCallback.status).toBe(400);
    expect(invalidCallback.headers.get('location')).toBeNull();
    expect(invalidCallback.headers.get('content-type')).toContain('text/html');
    expect(await invalidCallback.text()).toContain('Return to your client and try again.');
    const expired = await request(prefix + '/consent/expired', {}, '123');
    expect(expired.status).toBe(400);
    expect(expired.headers.get('content-type')).toContain('text/html');
    expect(await expired.text()).toContain('Authorization request expired. Start again in your client.');
    const wrongResource = new URLSearchParams(auth);
    wrongResource.set('resource', origin + '/not-mcp');
    expect(next(await authorize(wrongResource)).searchParams.get('error')).toBe('invalid_target');
    const noChallenge = new URLSearchParams(auth);
    noChallenge.delete('code_challenge');
    noChallenge.delete('code_challenge_method');
    expect(next(await authorize(noChallenge)).searchParams.get('error')).toBe('invalid_request');
    const nativeRegistration = await register('http://127.0.0.1:4333/callback', 'native');
    expect(nativeRegistration.status).toBe(201);
    const nativeAuth = new URLSearchParams(auth);
    nativeAuth.set('client_id', (await nativeRegistration.json()).client_id);
    nativeAuth.set('redirect_uri', 'http://127.0.0.1:4444/callback');
    expect(next(await authorize(nativeAuth)).pathname).toStartWith(prefix + '/consent/');
    nativeAuth.set('redirect_uri', 'http://127.0.0.1:4444/other');
    expect((await authorize(nativeAuth)).status).toBe(400);

    async function approve(decision: string, scope?: string) {
      const consent = next(await authorize());
      expect(consent.pathname).toStartWith(prefix + '/consent/');
      const consentResponse = await request(consent.pathname, {}, '123');
      expect(consentResponse.headers.get('referrer-policy')).toBe('same-origin');
      expect(consentResponse.headers.get('cache-control')).toBe('no-store');
      const page = await consentResponse.text();
      const style = page.match(/<style>([\s\S]*?)<\/style>/)?.[1];
      expect(style).toBeTruthy();
      const hash = createHash('sha256').update(style!).digest('base64');
      expect(consentResponse.headers.get('content-security-policy')).toBe(`default-src 'none'; style-src 'sha256-${hash}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`);
      expect(page).not.toContain('<script');
      expect(page).toContain('&lt;Demo&gt;');
      expect(page).toContain('claude.example.test');
      const csrf = page.match(/name="csrf" value="([\w-]+)"/)?.[1] ?? '';
      const body = new URLSearchParams({ decision, csrf, ...(scope ? { scope } : {}) });
      const options = { method: 'POST', body, headers: { Origin: origin } };
      expect((await request(consent.pathname, { ...options, headers: { Origin: 'https://wrong.test' } }, '123')).status).toBe(403);
      expect((await request(consent.pathname, { ...options, body: new URLSearchParams({ decision, csrf: 'bad' }) }, '123')).status).toBe(403);
      const resume = next(await request(consent.pathname, options, '123'));
      const result = await request(resume.pathname, {}, '123');
      expect(result.status).toBe(303);
      const redirect = next(result);
      expect(redirect.origin + redirect.pathname).toBe(callback);
      expect(redirect.searchParams.get('state')).toBe('test-state');
      expect(redirect.searchParams.get('iss')).toBe(origin);
      return redirect.searchParams;
    }

    expect((await approve('deny')).get('error')).toBe('access_denied');
    const code = (await approve('approve', 'admin:read')).get('code')!;
    const exchange = (code: string, code_verifier = verifier) => request(prefix + '/token', { method: 'POST', body: new URLSearchParams({
      grant_type: 'authorization_code', client_id, code, code_verifier, redirect_uri: callback, resource,
    }) });
    expect((await exchange(code, randomBytes(32).toString('base64url'))).status).toBe(400);
    const issued = await exchange(code);
    expect(issued.status).toBe(200);
    const tokens = await issued.json();
    expect(tokens.scope).toBe('admin:read');
    expect(tokens.expires_in).toBe(900);
    await new Promise<void>(resolve => server.close(() => resolve()));
    server = createOAuthServer(origin, database);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const verify = (token: string) => request('/internal/verify', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    expect(await (await verify(tokens.access_token)).json()).toMatchObject({ uid: '123', clientId: client_id, scopes: ['admin:read'] });
    const refresh = (refresh_token: string) => request(prefix + '/token', { method: 'POST', body: new URLSearchParams({
      grant_type: 'refresh_token', client_id, refresh_token, resource,
    }) });
    writeFileSync(registry, '456\n123\n');
    expect((await (await refresh(tokens.refresh_token)).json()).error).toBe('invalid_grant');
    writeFileSync(registry, '123\n456\n');
    const rotated = await (await refresh(tokens.refresh_token)).json();
    expect(typeof rotated.refresh_token).toBe('string');
    expect(rotated.refresh_token).not.toBe(tokens.refresh_token);
    expect((await (await refresh(tokens.refresh_token)).json()).error).toBe('invalid_grant');
    expect((await verify(rotated.access_token)).status).toBe(401);
    expect((await exchange(code)).status).toBe(400);

    const full = await (await exchange((await approve('full')).get('code')!)).json();
    expect(full.scope.split(' ').sort()).toEqual(['admin:inference', 'admin:read', 'admin:users']);
    const { grants } = await (await request('/internal/connections', {}, '123')).json();
    expect(grants).toHaveLength(1);
    const revoked = await request('/internal/connections', { method: 'POST', headers: { Origin: origin }, body: new URLSearchParams({ id: grants[0].id }) }, '123');
    expect(revoked.status).toBe(200);
    expect((await verify(full.access_token)).status).toBe(401);
    expect((await (await refresh(full.refresh_token)).json()).error).toBe('invalid_grant');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (previous === undefined) delete process.env.CONFIG_DIR; else process.env.CONFIG_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
