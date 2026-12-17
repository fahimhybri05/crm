import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient as MysqlClient } from './generated/mysql/client.js';
import { PrismaClient as PostgresqlClient } from './generated/postgresql/client.js';
import { databaseProvider } from './provider.js';

/** Typed as the MySQL client because it is the narrower one: what compiles works on both. */
export type PrismaClient = MysqlClient;

// The engines have different defaults, so the isolation level is fixed for both.
const transactionOptions = { isolationLevel: 'ReadCommitted' } as const;

function mysqlAdapter(databaseUrl: string, maxConnections: number): PrismaMariaDb {
  const url = new URL(databaseUrl);
  url.protocol = 'mariadb:';
  url.searchParams.set('connectionLimit', String(maxConnections));
  url.searchParams.set('timezone', 'Z');
  return new PrismaMariaDb(url.href);
}

export function createPrismaClient(
  databaseUrl: string,
  { maxConnections = 10 }: { maxConnections?: number } = {},
): PrismaClient {
  if (databaseProvider(databaseUrl) === 'mysql') {
    return new MysqlClient({
      adapter: mysqlAdapter(databaseUrl, maxConnections),
      transactionOptions,
    });
  }
  const client: unknown = new PostgresqlClient({
    adapter: new PrismaPg({ connectionString: databaseUrl, max: maxConnections }),
    transactionOptions,
  });
  return client as PrismaClient;
}
