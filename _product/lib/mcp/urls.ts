export const mcpPath = '/api/mcp';
export const resourceMetadataPath = '/.well-known/oauth-protected-resource/api/mcp';
export const authorizationMetadataPath = '/.well-known/oauth-authorization-server';
export const scopes = ['admin:read', 'admin:users', 'admin:inference'] as const;
export type AdminScope = typeof scopes[number];

export const oauthLoopback = 'http://127.0.0.1:3100';

export function mcpUrls(origin: string) {
  return {
    issuer: origin,
    resource: origin + mcpPath,
    resourceMetadata: origin + resourceMetadataPath,
  };
}
