import type { Prisma } from '@crm/db';
import type { Actor } from './actor.js';

const HIDDEN = new Set([
  'phone',
  'email',
  'firstName',
  'lastName',
  'legalName',
  'address',
  'rawText',
]);

const comparable = (value: unknown): unknown =>
  value instanceof Date ? value.toISOString() : (value ?? null);

/** Lists changed fields. Personal values are replaced, so the audit log holds no personal data. */
export function changes(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): Prisma.InputJsonObject {
  const diff: Record<string, Prisma.InputJsonValue> = {};
  for (const [key, value] of Object.entries(after)) {
    if (value === undefined) continue;
    const from = comparable(before[key]);
    const to = comparable(value);
    if (JSON.stringify(from) === JSON.stringify(to)) continue;
    diff[key] = HIDDEN.has(key)
      ? { changed: true }
      : ({ from, to } as unknown as Prisma.InputJsonObject);
  }
  return diff;
}

/** Writes an audit entry in the caller's transaction, so neither can exist without the other. */
export async function audit(
  tx: Prisma.TransactionClient,
  actor: Actor,
  action: string,
  entity: string,
  entityId: string,
  diff: Prisma.InputJsonObject = {},
): Promise<void> {
  await tx.auditLog.create({
    data: { actorId: actor.userId, action, entity, entityId, diff, ip: actor.ip },
  });
}
