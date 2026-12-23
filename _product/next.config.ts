import type { NextConfig } from 'next';

const config: NextConfig = {
  basePath: '/admin',
  trailingSlash: true,
  output: 'standalone',
  outputFileTracingRoot: process.cwd(),
  serverExternalPackages: ['oidc-provider'],
  poweredByHeader: false,
  devIndicators: false,
  experimental: { authInterrupts: true },
  async headers() {
    // The OAuth browser routes forward the consent page's own policy.
    return [{ source: '/((?!oauth/(?:authorize|consent)(?:/|$)).*)', headers: [
      { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
    ] }];
  },
};

export default config;
