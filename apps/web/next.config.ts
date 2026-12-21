import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async rewrites() {
    const port = process.env.API_PORT ?? '3101';
    if (!/^\d+$/.test(port)) throw new Error('API_PORT must be a numeric loopback port.');
    return [{ source: '/api/:path*', destination: `http://127.0.0.1:${port}/:path*` }];
  },
};
export default nextConfig;
