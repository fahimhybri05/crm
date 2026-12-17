import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { createPrismaClient } from './client.js';
import { seed } from './seed.js';

const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) loadEnvFile(envFile);

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');

const prisma = createPrismaClient(url);
try {
  await seed(prisma);
  console.info('Reference data is in place.');
} finally {
  await prisma.$disconnect();
}
