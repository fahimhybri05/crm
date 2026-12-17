import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startServer } from '../test/servers.ts';

/**
 * Writes the next migration for both databases by comparing the schema with all existing
 * migrations on temporary servers. It never connects to the database in .env.
 */
const name = process.argv[2];
if (!name || !/^[a-z0-9_]+$/.test(name)) {
  throw new Error('Usage: pnpm --filter @crm/db migration:new <lower_case_name>');
}
const cwd = fileURLToPath(new URL('..', import.meta.url));
const timestamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);

for (const provider of ['postgresql', 'mysql'] as const) {
  const server = await startServer(provider);
  try {
    const prisma = (...args: string[]) =>
      execFileSync('pnpm', ['exec', 'prisma', 'migrate', ...args], {
        cwd,
        env: { ...process.env, DATABASE_URL: server.url },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
      });
    prisma('deploy');
    const sql = prisma(
      'diff',
      '--from-config-datasource',
      '--to-schema',
      `prisma/${provider}/schema.prisma`,
      '--script',
    ).replaceAll('utf8mb4_unicode_ci', 'utf8mb4_bin');
    const directory = `${cwd}prisma/${provider}/migrations/${timestamp}_${name}`;
    mkdirSync(directory);
    writeFileSync(`${directory}/migration.sql`, sql);
    console.info(`Wrote ${directory}/migration.sql`);
  } finally {
    await server.stop();
  }
}
console.info('Add triggers and CHECK constraints by hand, then run the tests.');
