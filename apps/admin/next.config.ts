import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: [
    '@our-intel/ui',
    '@our-intel/design-tokens',
    '@our-intel/api-contracts',
    '@our-intel/shared-types',
    '@our-intel/validation-schemas',
  ],
};

export default nextConfig;
