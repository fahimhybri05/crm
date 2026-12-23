import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';
import { databaseProvider } from '../src/provider.ts';

/** Writes one complete copy of the database to a folder and removes copies that are too old. */
const DAY_MS = 86_400_000;
const NAME = /^crm-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})Z\.(?:dump|sql\.gz)$/;

const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) loadEnvFile(envFile);

const directory = process.argv[2] ?? process.env.BACKUP_DIR;
const keepDays = Number(process.env.BACKUP_KEEP_DAYS ?? 30);
const databaseUrl = process.env.BACKUP_DATABASE_URL || process.env.DATABASE_URL;
if (!directory || !databaseUrl || !(keepDays >= 1)) {
  console.error('Usage: pnpm db:backup <folder>, with DATABASE_URL set and BACKUP_KEEP_DAYS >= 1');
  process.exit(1);
}

const url = new URL(databaseUrl);
const name = decodeURIComponent(url.pathname.slice(1));
const user = decodeURIComponent(url.username);
const password = decodeURIComponent(url.password);

// The password goes through the environment, because other users can read a command line.
const [command, args, secret] =
  databaseProvider(databaseUrl) === 'postgresql'
    ? ([
        'pg_dump',
        ['--format=custom', '--no-owner', '--no-privileges', '--host', url.hostname].concat([
          '--port',
          url.port || '5432',
          '--username',
          user,
          name,
        ]),
        {
          PGPASSWORD: password,
          ...(url.searchParams.has('sslmode') && {
            PGSSLMODE: url.searchParams.get('sslmode') ?? '',
          }),
        },
      ] as const)
    : ([
        'mysqldump',
        ['--single-transaction', '--no-tablespaces', '--set-gtid-purged=OFF', '--hex-blob']
          .concat(['--protocol=TCP', '--host', url.hostname, '--port', url.port || '3306'])
          .concat(['--user', user, name]),
        { MYSQL_PWD: password },
      ] as const);

mkdirSync(directory, { recursive: true, mode: 0o700 });
const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
const file = join(directory, `crm-${stamp}Z.${command === 'pg_dump' ? 'dump' : 'sql.gz'}`);
const partial = `${file}.partial`;

try {
  const dump = spawn(command, args, {
    env: { ...process.env, ...secret },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exit = once(dump, 'exit') as Promise<[number | null]>;
  const output = createWriteStream(partial, { mode: 0o600 });
  await (command === 'pg_dump'
    ? pipeline(dump.stdout, output)
    : pipeline(dump.stdout, createGzip(), output));
  const [code] = await exit;
  if (code !== 0) throw new Error(`${command} stopped with code ${code}`);
  renameSync(partial, file);
} catch (error) {
  rmSync(partial, { force: true });
  console.error('The backup failed:', error instanceof Error ? error.message : error);
  process.exit(1);
}

const oldest = Date.now() - keepDays * DAY_MS;
for (const entry of readdirSync(directory)) {
  const taken = NAME.exec(entry)?.[1]?.replace(/T(\d\d)-(\d\d)-(\d\d)/, 'T$1:$2:$3Z');
  if (taken && Date.parse(taken) < oldest) rmSync(join(directory, entry));
}
console.info(`Backup written to ${file}`);

// Uploaded files are never changed, so a mirror next to the dumps stays complete: each run copies
// only what is new. A file the retention purge removed (ADR 0013) moves to files-removed/<stamp>
// and is kept as long as the dumps that still list it, then deleted with them. The dump and the
// mirror together restore the CRM.
const root = fileURLToPath(new URL('../../../', import.meta.url));
const setting = process.env.FILE_STORAGE_DIR || 'storage/files';
const files = isAbsolute(setting) ? setting : resolve(root, setting);
if (existsSync(files)) {
  const removed = join(directory, 'files-removed');
  const mirror = join(directory, 'files');
  // A purge removes a few files at a time. Far fewer files in storage than in the mirror means a
  // wrong FILE_STORAGE_DIR or an unmounted disk, so nothing is moved aside then.
  const stored = countFiles(files);
  const mirrored = countFiles(mirror);
  const followRemovals = stored * 2 >= mirrored;
  if (!followRemovals) {
    console.error(
      `${files} holds ${stored} files and the backup ${mirrored}. Files missing from storage were kept in the backup; check FILE_STORAGE_DIR.`,
    );
  }
  const copy = spawn(
    'rsync',
    [
      '-a',
      '--ignore-existing',
      ...(followRemovals ? ['--delete', '--backup', `--backup-dir=${join(removed, stamp)}`] : []),
      `${files}/`,
      `${mirror}/`,
    ],
    { stdio: ['ignore', 'inherit', 'inherit'] },
  );
  const [code] = (await once(copy, 'exit')) as [number | null];
  if (code !== 0) {
    console.error(`Copying the uploaded files failed: rsync stopped with code ${code}`);
    process.exit(1);
  }
  console.info(`Uploaded files copied to ${mirror}`);
  if (existsSync(removed)) {
    for (const entry of readdirSync(removed)) {
      const taken = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/.test(entry)
        ? Date.parse(entry.replace(/T(\d\d)-(\d\d)-(\d\d)/, 'T$1:$2:$3Z'))
        : Number.NaN;
      if (taken < oldest) rmSync(join(removed, entry), { recursive: true, force: true });
    }
  }
}

function countFiles(folder: string): number {
  if (!existsSync(folder)) return 0;
  return readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) =>
    entry.isFile(),
  ).length;
}
