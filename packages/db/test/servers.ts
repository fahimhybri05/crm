import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { createDB } from 'mysql-memory-server';
import type { DatabaseProvider } from '../src/provider.js';

export interface TestServer {
  url: string;
  stop(): Promise<void>;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer().on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => {
        resolve(port);
      });
    });
  });

async function startPostgresql(): Promise<TestServer> {
  const directory = mkdtempSync(join(tmpdir(), 'crm-db-test-'));
  const port = await freePort();
  const server = new EmbeddedPostgres({
    databaseDir: join(directory, 'data'),
    port,
    user: 'postgres',
    password: 'test',
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => undefined,
  });
  await server.initialise();
  await server.start();
  return {
    url: `postgresql://postgres:test@127.0.0.1:${port}/postgres`,
    stop: async () => {
      await server.stop();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

/**
 * Runs an action with an installed mysqld hidden. Linux packages confine it to its own data
 * directory, so it cannot run a temporary server; a separate copy is downloaded once and reused.
 */
async function withoutInstalledMysql<T>(action: () => Promise<T>): Promise<T> {
  const path = process.env.PATH ?? '';
  const tools = mkdtempSync(join(tmpdir(), 'crm-db-tools-'));
  const isHidden = (directory: string) => existsSync(join(directory, 'mysqld'));
  const directories = path.split(delimiter);
  // ldconfig usually sits next to mysqld, and starting the downloaded copy needs it.
  const ldconfig = directories
    .filter(isHidden)
    .map((directory) => join(directory, 'ldconfig'))
    .find(existsSync);
  if (ldconfig) symlinkSync(ldconfig, join(tools, 'ldconfig'));
  process.env.PATH = [...directories.filter((d) => !isHidden(d)), tools].join(delimiter);
  try {
    return await action();
  } finally {
    process.env.PATH = path;
    rmSync(tools, { recursive: true, force: true });
  }
}

async function startMysql(): Promise<TestServer> {
  const server = await withoutInstalledMysql(() => createDB({ version: '8.4.x', dbName: 'crm' }));
  return {
    url: `mysql://${server.username}@127.0.0.1:${server.port}/crm`,
    stop: () => server.stop(),
  };
}

/** Starts a temporary, empty database server. */
export const startServer = (provider: DatabaseProvider): Promise<TestServer> =>
  provider === 'mysql' ? startMysql() : startPostgresql();
