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
    return [{ source: '/:path*', headers: [
      { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
    ] }];
  },
};

export default config;
