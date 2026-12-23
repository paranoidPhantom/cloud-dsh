import { generateKeyPairSync, sign } from 'node:crypto';

const issuer = 'http://mock:9000';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

export async function mock(request: Request) {
  const { pathname } = new URL(request.url);
  if (pathname === '/.well-known/openid-configuration') return Response.json({
    issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/keys`, id_token_signing_alg_values_supported: ['RS256', 'ES256K'],
    code_challenge_methods_supported: ['S256'],
  });
  if (pathname === '/keys') return Response.json({
    keys: [
      { ...publicKey.export({ format: 'jwk' }), use: 'sig', alg: 'RS256', kid: 'test' },
      // Telegram advertises an unsupported curve alongside its RSA signing key.
      {
        kty: 'EC', crv: 'secp256k1', alg: 'ES256K', use: 'sig', kid: 'test-es256k',
        x: 'y8QfHO-XdcwxRZ_wBT1PXpl1bPpZ53rVtbgwMS-Qctk',
        y: 'x_YkwGobDzFGDlMvCov77sFh1YDFyu_9vPOcfIInnmA',
      },
    ],
  });
  if (pathname === '/token') {
    const code = new URLSearchParams(await request.text()).get('code') ?? '';
    const [uid, nonce] = code.split(':');
    if (!['123', '456'].includes(uid)) return new Response(null, { status: 400 });
    const iat = Math.floor(Date.now() / 1000);
    const claims = { iss: issuer, sub: uid, id: uid, aud: 'test', iat, exp: iat + 3600, nonce };
    const jwt = `${encode({ alg: 'RS256', kid: 'test' })}.${encode(claims)}`;
    const signature = sign('sha256', Buffer.from(jwt), privateKey).toString('base64url');
    return Response.json({ id_token: `${jwt}.${signature}`, access_token: 'fixture', token_type: 'Bearer', expires_in: 3600 });
  }
  if (pathname === '/v1/chat/completions') {
    const { model, stream } = await request.json() as any;
    if (request.headers.get('authorization') !== 'Bearer fixture' || request.headers.get('x-user') !== '123' ||
        model !== 'mock/fast' || !stream) return new Response(null, { status: 400 });
    const event = { choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } };
    return new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  }
  return new Response(null, { status: 404 });
}

if (import.meta.main) Bun.serve({ port: 9000, fetch: mock });
