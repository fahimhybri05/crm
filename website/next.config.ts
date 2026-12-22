import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const env = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(env)) loadEnvFile(env);

const config: NextConfig = {
  poweredByHeader: false,
  images: { unoptimized: true },
};

export default config;
