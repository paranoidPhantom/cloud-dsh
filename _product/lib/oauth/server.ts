import { createHmac, generateKeyPairSync, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import Provider, { errors, interactionPolicy } from 'oidc-provider';
import { AdminError, requireAdministrator } from '../admin';
import { authorizationMetadataPath, mcpUrls, scopes } from '../mcp/urls';
import { openOAuthStore } from './store';

const prefix = '/admin/oauth';
const authorizePath = `${prefix}/authorize`;
const consentPath = `${prefix}/consent`;
const tokenPath = `${prefix}/token`;
const registerPath = `${prefix}/register`;
const revokePath = `${prefix}/revoke`;
const jwksPath = `${prefix}/jwks`;
const day = 86400;

const labels = {
  'admin:read': 'Read users, policies, usage and the inference catalog',
  'admin:users': 'Manage admission, sleep policies and provider access',
  'admin:inference': 'Manage upstreams, providers and models (grants control over inference credentials)',
};

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function form(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    throw new AdminError('Expected form data.', 415);
  }
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 8192) throw new AdminError('Form is too large.', 413);
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString());
}

function browserAdmin(req: IncomingMessage) {
  const header = (process.env.IDENTITY_HEADER || 'X-Forwarded-Email').toLowerCase();
  const value = req.headers[header];
  return requireAdministrator(typeof value === 'string' ? value : null).users[0];
}

export function createOAuthServer(origin: string, database: string) {
  if (new URL(origin).origin !== origin || !origin.startsWith('https://')) {
    throw new Error('ADMIN_ORIGIN must be the canonical HTTPS origin.');
  }
  const { resource } = mcpUrls(origin);
  const store = openOAuthStore(database);
  const policy = interactionPolicy.base();
  policy.clear();
  policy.add(new interactionPolicy.Prompt({ name: 'consent' }, new interactionPolicy.Check(
    'admin_approval', 'The administrator must authorize this connection.', 'consent_required',
    ctx => !ctx.oidc.result?.consent?.grantId,
  )));
  const csrfKey = store.secret('csrf');
  const csrf = (uid: string, interaction: string) => createHmac('sha256', csrfKey)
    .update(`${uid}:${interaction}`).digest('base64url');
  const signingKey = store.secret('signing-key', () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    return JSON.stringify(privateKey.export({ format: 'jwk' }));
  });

  const provider = new Provider(origin, {
    adapter: store.adapter,
    jwks: { keys: [JSON.parse(signingKey)] },
    clientAuthMethods: ['none'],
    clientDefaults: { token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] },
    cookies: {
      keys: [store.secret('cookies')],
      names: { session: 'mcp_session', interaction: 'mcp_interaction', resume: 'mcp_resume' },
      short: { secure: true, httpOnly: true, sameSite: 'lax', signed: true },
      long: { secure: true, httpOnly: true, sameSite: 'lax', signed: true, path: authorizePath },
    },
    // This OAuth server delegates login to Telegram. Advertise only the MCP resource scopes.
    scopes: [],
    responseTypes: ['code'],
    pkce: { required: () => true },
    routes: { authorization: authorizePath, token: tokenPath, registration: registerPath, revocation: revokePath, jwks: jwksPath },
    ttl: { Interaction: 600, AuthorizationCode: 60, Grant: 90 * day, RefreshToken: 30 * day, AccessToken: 900, Session: 600 },
    interactions: { policy, url: (_ctx, interaction) => `${consentPath}/${interaction.uid}` },
    findAccount: async (_ctx, uid) => {
      try { requireAdministrator(uid); } catch { return undefined; }
      return { accountId: uid, claims: () => ({ sub: uid }) };
    },
    loadExistingGrant: ctx => {
      const grantId = ctx.oidc.result?.consent?.grantId;
      return grantId ? ctx.oidc.provider.Grant.find(grantId) : undefined;
    },
    issueRefreshToken: (_ctx, client) => client.grantTypeAllowed('refresh_token'),
    rotateRefreshToken: true,
    expiresWithSession: () => false,
    extraClientMetadata: {
      properties: ['redirect_uris', 'sector_identifier_uri'],
      validator(_ctx, key, value) {
        if (key === 'sector_identifier_uri' && value !== undefined) throw new errors.InvalidClientMetadata('Unsupported client metadata.');
        if (key !== 'redirect_uris' || !Array.isArray(value)) return;
        if (!value.length || value.length > 10 || value.some(uri => {
          if (typeof uri !== 'string' || uri.length > 2048) return true;
          const parsed = URL.parse(uri);
          return !parsed || !!(parsed.username || parsed.password || parsed.hash)
            || (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)));
        })) throw new errors.InvalidClientMetadata('Use HTTPS or native loopback redirect URIs.');
      },
    },
    fetch: async () => { throw new Error('Outbound OAuth requests are disabled.'); },
    features: {
      devInteractions: { enabled: false }, userinfo: { enabled: false }, rpInitiatedLogout: { enabled: false },
      pushedAuthorizationRequests: { enabled: false }, dPoP: { enabled: false },
      registration: { enabled: true }, revocation: { enabled: true },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => resource,
        useGrantedResource: () => true,
        getResourceServerInfo: (_ctx, target) => {
          if (target !== resource) throw new errors.InvalidTarget('Unknown MCP resource.');
          return { scope: scopes.join(' '), audience: resource, accessTokenFormat: 'opaque', accessTokenTTL: 900 };
        },
      },
    },
    renderError(ctx) { ctx.type = 'text/plain'; ctx.body = 'OAuth authorization failed. Return to your client and try again.'; },
  });
  provider.proxy = true;
  const handleOAuth = provider.callback();
  let registrations = 0;
  let resetAt = 0;

  async function handleConsent(req: IncomingMessage, res: ServerResponse, path: string, uid: string) {
    const interaction = await provider.interactionDetails(req, res).catch(() => {
      throw new AdminError('Authorization request expired. Start again in your client.', 400);
    });
    if (path !== `${consentPath}/${interaction.uid}`) throw new AdminError('Invalid authorization request.', 400);
    const { client_id, redirect_uri, scope } = interaction.params;
    const client = typeof client_id === 'string' && await provider.Client.find(client_id);
    if (!client || typeof redirect_uri !== 'string' || typeof scope !== 'string') {
      throw new AdminError('Invalid authorization request.', 400);
    }
    const requested = scopes.filter(item => scope.split(' ').includes(item));
    if (!requested.length) throw new AdminError('No admin permissions requested.', 400);
    if (req.method === 'POST') {
      if (req.headers.origin !== origin) throw new AdminError('Invalid request origin.', 403);
      const input = await form(req);
      const expected = Buffer.from(csrf(uid, interaction.uid));
      const actual = Buffer.from(input.get('csrf') ?? '');
      if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
        throw new AdminError('Invalid consent request.', 403);
      }
      const selected = requested.filter(item => input.get('decision') === 'full' || input.getAll('scope').includes(item));
      if (!['approve', 'full'].includes(input.get('decision') ?? '') || !selected.length) {
        return provider.interactionFinished(req, res, { error: 'access_denied' });
      }
      requireAdministrator(uid);
      const grant = new provider.Grant({ accountId: uid, clientId: client.clientId });
      grant.addResourceScope(resource, selected);
      const denied = requested.filter(item => !selected.includes(item));
      if (denied.length) grant.rejectResourceScope(resource, denied);
      const grantId = await grant.save();
      return provider.interactionFinished(req, res, { login: { accountId: uid, remember: false }, consent: { grantId } });
    }
    const options = requested.map(item => `<label><input type="checkbox" name="scope" value="${item}"${item === 'admin:read' ? ' checked' : ''}> ${labels[item]}</label><br>`).join('');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    });
    res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Authorize MCP client</title>
      <h1>Authorize ${escapeHtml(client.clientName ?? 'MCP client')}</h1>
      <p>Signed in as administrator ${escapeHtml(uid)}. The client name is self-reported.</p>
      <p>Redirect to: <strong>${escapeHtml(new URL(redirect_uri).host)}</strong></p>
      <form method="post"><input type="hidden" name="csrf" value="${csrf(uid, interaction.uid)}">
      ${options}<p><button name="decision" value="approve">Authorize selected</button>
      <button name="decision" value="full">Authorize all requested</button>
      <button name="decision" value="deny">Deny</button></p></form></html>`);
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const path = new URL(req.url!, origin).pathname;
    req.headers.host = new URL(origin).host;
    req.headers['x-forwarded-host'] = req.headers.host;
    req.headers['x-forwarded-proto'] = 'https';
    delete req.headers['x-forwarded-port'];

    if (path === '/internal/verify' && req.method === 'POST') {
      const match = /^Bearer ([A-Za-z0-9_-]+)$/i.exec(req.headers.authorization ?? '');
      const token = match && await provider.AccessToken.find(match[1]);
      const grant = token && await provider.Grant.find(token.grantId);
      if (!token || token.aud !== resource || !grant || grant.accountId !== token.accountId || grant.clientId !== token.clientId) {
        return json(res, 401, { error: 'invalid_token' });
      }
      return json(res, 200, { uid: token.accountId, scopes: [...token.scopes], clientId: token.clientId, expiresAt: token.exp });
    }
    if (path === '/internal/connections' && ['GET', 'POST'].includes(req.method!)) {
      const uid = browserAdmin(req);
      if (req.method === 'POST') {
        if (req.headers.origin !== origin) throw new AdminError('Invalid request origin.', 403);
        const id = (await form(req)).get('id');
        if (!id) throw new AdminError('Connection ID required.', 400);
        store.revokeGrants(uid, id === 'all' ? undefined : id);
        return json(res, 200, { revoked: true });
      }
      const grants = await Promise.all(store.listGrants(uid).map(async ({ id, payload }) => {
        const client = payload.clientId && await provider.Client.find(payload.clientId);
        const granted = (payload.resources as Record<string, string> | undefined)?.[resource] ?? '';
        return { id, name: (client && client.clientName) || 'MCP client', createdAt: payload.iat, scopes: granted.split(' ') };
      }));
      return json(res, 200, { grants });
    }
    if (path.startsWith(`${consentPath}/`) && ['GET', 'POST'].includes(req.method!)) {
      return handleConsent(req, res, path, browserAdmin(req));
    }
    if ((path === authorizePath || path.startsWith(`${authorizePath}/`)) && req.method === 'GET') {
      browserAdmin(req);
      return handleOAuth(req, res);
    }
    if (path === registerPath && req.method === 'POST') {
      if (Date.now() >= resetAt) { registrations = 0; resetAt = Date.now() + 60_000; }
      if (++registrations > 60) return json(res, 429, { error: 'temporarily_unavailable' });
      return handleOAuth(req, res);
    }
    if (path === authorizationMetadataPath && req.method === 'GET') {
      return json(res, 200, {
        issuer: origin, authorization_endpoint: origin + authorizePath, token_endpoint: origin + tokenPath,
        registration_endpoint: origin + registerPath, revocation_endpoint: origin + revokePath,
        authorization_response_iss_parameter_supported: true, response_types_supported: ['code'],
        response_modes_supported: ['query'], grant_types_supported: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'], scopes_supported: scopes,
      });
    }
    if ((path === jwksPath && req.method === 'GET')
      || ([tokenPath, revokePath].includes(path) && req.method === 'POST')) return handleOAuth(req, res);
    return json(res, 404, { error: 'Not found.' });
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(error => {
      if (res.headersSent) { res.destroy(); return; }
      const status = error instanceof AdminError ? error.status : 503;
      json(res, status, { error: error instanceof AdminError ? error.message : 'OAuth service unavailable.' });
    });
  });
  const cleanup = setInterval(() => store.prune(), 60_000).unref();
  server.once('close', () => { clearInterval(cleanup); store.close(); });
  return server;
}
