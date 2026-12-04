import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['@pkmn/sim', '@smogon/calc', '@pkmn/dex', '@pkmn/client'],
};

export default nextConfig;
