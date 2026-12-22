import { createMcpHandler, McpServer, type CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AdminError, requireAdministrator, snapshot, update } from '../admin';
import { command, uid, type Command } from '../schema';
import type { AdminScope } from './urls';

type Session = ReturnType<typeof requireAdministrator>;
type Authorization = { uid: string; scopes: string[] };

const empty = z.strictObject({});
const user = z.strictObject({ uid });
const result = z.strictObject({ data: z.unknown() });
const saved = z.strictObject({ saved: z.literal(true) });
const success = { saved: true } as const;

function errorResult(message: string, challenge?: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
    ...(challenge && { _meta: { 'mcp/www_authenticate': [challenge] } }),
  };
}

export function createAdminMcp(authorization: Authorization, challenge: (scope: AdminScope) => string) {
  return createMcpHandler(() => {
    const server = new McpServer({ name: 'cloud-dsh-admin', version: '1.0.0' });

    function read<S extends typeof empty | typeof user>(name: string, description: string, inputSchema: S,
      run: (session: Session, input: z.output<S>) => unknown) {
      server.registerTool<typeof result, z.ZodObject>(name, {
        description, inputSchema, outputSchema: result,
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        _meta: { securitySchemes: [{ type: 'oauth2', scopes: ['admin:read'] }] },
      }, async (input): Promise<CallToolResult> => {
        try {
          if (!authorization.scopes.includes('admin:read')) return errorResult('Read access is required.', challenge('admin:read'));
          const structuredContent = { data: run(requireAdministrator(authorization.uid), input as z.output<S>) };
          return { structuredContent, content: [{ type: 'text', text: JSON.stringify(structuredContent) }] };
        } catch (error) {
          return errorResult(error instanceof AdminError ? error.message : 'Configuration unavailable.');
        }
      });
    }

    function write<S extends z.ZodObject>(name: string, description: string, scope: AdminScope,
      inputSchema: S, operation: (input: z.output<S>) => Command, destructive = false) {
      server.registerTool<typeof saved, z.ZodObject>(name, {
        description, inputSchema, outputSchema: saved,
        annotations: { readOnlyHint: false, destructiveHint: destructive, openWorldHint: false },
        _meta: { securitySchemes: [{ type: 'oauth2', scopes: [scope] }] },
      }, async (input): Promise<CallToolResult> => {
        try {
          if (!authorization.scopes.includes(scope)) return errorResult(`Permission ${scope} is required.`, challenge(scope));
          update(requireAdministrator(authorization.uid), operation(input as z.output<S>));
          return { structuredContent: success, content: [{ type: 'text', text: 'Saved. Services reload independently.' }] };
        } catch (error) {
          return errorResult(error instanceof AdminError ? error.message : 'Configuration unavailable.');
        }
      });
    }

    read('get_overview', 'Read counts and the current admission revision.', empty, session => {
      const { users, version, catalog } = snapshot(session);
      return { userCount: users.length, version, inferenceCatalogAvailable: catalog !== null };
    });
    read('list_users', 'List admitted users and the admission revision.', empty, session => {
      const { users, version } = snapshot(session);
      return { users, version };
    });
    read('get_user', 'Read a user’s sleep policy and provider access, including revisions.', user, (session, { uid }) => {
      const { sleep, access } = snapshot(session, uid);
      return { uid, sleep, access };
    });
    read('get_usage', 'Read a user’s managed inference usage by period.', user, (session, { uid }) => snapshot(session, uid).usage?.periods ?? null);
    read('get_usage_errors', 'Read a user’s recent sanitized managed inference errors.', user, (session, { uid }) => snapshot(session, uid).usage?.errors ?? null);
    read('get_inference_catalog', 'Read the redacted inference catalog and its revision.', empty, session => snapshot(session).catalog);

    const [admission, sleep, access, upstream, provider, model] = command.options;
    const admissionInput = admission.omit({ action: true });
    const sleepInput = sleep.omit({ action: true });
    const accessInput = access.omit({ action: true });
    const upstreamInput = upstream.omit({ action: true });
    const providerInput = provider.omit({ action: true });
    const modelInput = model.omit({ action: true });

    write('admit_user', 'Admit a UID. Use the version from list_users.', 'admin:users', admissionInput, args => ({ ...args, action: 'admit' }));
    write('revoke_user', 'Withdraw admission. May disrupt active work. Use the version from list_users.', 'admin:users', admissionInput, args => ({ ...args, action: 'revoke' }), true);
    write('set_sleep_policy', 'Replace a user’s sleep override. Use the sleep version from get_user.', 'admin:users', sleepInput, args => ({ ...args, action: 'sleep' }));
    write('set_provider_access', 'Replace a user’s provider access overrides. Use the access version from get_user.', 'admin:users', accessInput, args => ({ ...args, action: 'access' }));

    write('set_upstream', 'Create or replace an HTTPS upstream. Use the version from get_inference_catalog.', 'admin:inference',
      upstreamInput.extend({ value: upstream.shape.value.unwrap() }), args => ({ ...args, action: 'upstream' }));
    write('delete_upstream', 'Delete an unused upstream. Use the version from get_inference_catalog.', 'admin:inference',
      upstreamInput.omit({ value: true }), args => ({ ...args, action: 'upstream', value: null }), true);
    write('set_provider', 'Create or update a virtual provider. Use the version from get_inference_catalog.', 'admin:inference',
      providerInput.extend({ value: provider.shape.value.unwrap() }), args => ({ ...args, action: 'provider' }));
    write('delete_provider', 'Delete a virtual provider without models or access overrides. Use the version from get_inference_catalog.', 'admin:inference',
      providerInput.omit({ value: true }), args => ({ ...args, action: 'provider', value: null }), true);
    write('set_model', 'Create or update a model route. Use the version from get_inference_catalog.', 'admin:inference',
      modelInput.extend({ value: model.shape.value.unwrap() }), args => ({ ...args, action: 'model' }));
    write('delete_model', 'Delete a model route. Use the version from get_inference_catalog.', 'admin:inference',
      modelInput.omit({ value: true }), args => ({ ...args, action: 'model', value: null }), true);
    return server;
  }, { legacy: 'stateless', responseMode: 'sse', maxRequestBodySize: 64 * 1024 });
}
