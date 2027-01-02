import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    const apiBase =
      process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api';
    return [{ source: '/api/:path*', destination: `${apiBase}/:path*` }];
  },
  transpilePackages: [
    '@our-intel/ui',
    '@our-intel/design-tokens',
    '@our-intel/api-contracts',
    '@our-intel/shared-types',
    '@our-intel/validation-schemas',
  ],
};

export default nextConfig;
