import { businessPolicySchema, type BusinessPolicy, type IsoDate } from '@crm/domain';
import type { Prisma } from './generated/mysql/client.js';

export interface ActivePolicy {
  version: number;
  config: BusinessPolicy;
}

/** Loads the policy in force on a date. The newest version wins when several share a start date. */
export async function loadPolicy(db: Prisma.TransactionClient, on: IsoDate): Promise<ActivePolicy> {
  const row = await db.policyVersion.findFirst({
    where: { effectiveFrom: { lte: new Date(on) } },
    orderBy: [{ effectiveFrom: 'desc' }, { version: 'desc' }],
    select: { version: true, config: true },
  });
  if (!row) throw new Error(`No business policy is in force on ${on}`);
  return { version: row.version, config: businessPolicySchema.parse(row.config) };
}
