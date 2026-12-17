import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';
import { databaseProvider } from './src/provider.ts';

const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(envFile)) loadEnvFile(envFile);

// Always set a URL: without one, `prisma migrate diff` prints nothing and still exits 0.
const url = process.env.DATABASE_URL ?? 'postgresql://';
const directory = `prisma/${databaseProvider(url)}`;

export default defineConfig({
  schema: `${directory}/schema.prisma`,
  migrations: { path: `${directory}/migrations` },
  datasource: { url },
});
