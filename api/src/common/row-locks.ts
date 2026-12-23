import { Prisma } from '@crm/db';

/** Tables a purge must hold while it checks and blanks them. */
export type LockedTable =
  | 'customers'
  | 'leads'
  | 'agent_applications'
  | 'stored_files'
  | 'imports'
  | 'reconciliation_imports';

/**
 * Holds rows until the transaction ends, without changing them (an update would move
 * `updated_at`, which the retention periods count from). "update" excludes every other lock;
 * "share" lets other readers in but makes a purge wait. Same SQL on PostgreSQL and MySQL.
 */
export async function lockRows(
  tx: Prisma.TransactionClient,
  table: LockedTable,
  ids: readonly string[],
  mode: 'update' | 'share',
): Promise<void> {
  if (ids.length === 0) return;
  const list = Prisma.join(ids);
  // Each statement is written out: table names are never built from text.
  const statements: Record<LockedTable, Record<'update' | 'share', Prisma.Sql>> = {
    customers: {
      update: Prisma.sql`SELECT id FROM customers WHERE id IN (${list}) FOR UPDATE`,
      share: Prisma.sql`SELECT id FROM customers WHERE id IN (${list}) FOR SHARE`,
    },
    leads: {
      update: Prisma.sql`SELECT id FROM leads WHERE id IN (${list}) FOR UPDATE`,
      share: Prisma.sql`SELECT id FROM leads WHERE id IN (${list}) FOR SHARE`,
    },
    agent_applications: {
      update: Prisma.sql`SELECT id FROM agent_applications WHERE id IN (${list}) FOR UPDATE`,
      share: Prisma.sql`SELECT id FROM agent_applications WHERE id IN (${list}) FOR SHARE`,
    },
    stored_files: {
      update: Prisma.sql`SELECT id FROM stored_files WHERE id IN (${list}) FOR UPDATE`,
      share: Prisma.sql`SELECT id FROM stored_files WHERE id IN (${list}) FOR SHARE`,
    },
    imports: {
      update: Prisma.sql`SELECT id FROM imports WHERE id IN (${list}) FOR UPDATE`,
      share: Prisma.sql`SELECT id FROM imports WHERE id IN (${list}) FOR SHARE`,
    },
    reconciliation_imports: {
      update: Prisma.sql`SELECT id FROM reconciliation_imports WHERE id IN (${list}) FOR UPDATE`,
      share: Prisma.sql`SELECT id FROM reconciliation_imports WHERE id IN (${list}) FOR SHARE`,
    },
  };
  await tx.$queryRaw(statements[table][mode]);
}
