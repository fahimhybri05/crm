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

const comparable = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString();
  // JSON cannot hold a bigint. Cents stay exact: a number while safe, otherwise text.
  if (typeof value === 'bigint') {
    return value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER)
      ? Number(value)
      : value.toString();
  }
  return value ?? null;
};

/**
 * Lists changed fields. Personal values are replaced, so the audit log holds no personal data.
 * `hidden` names more fields to replace, for records whose own fields hold personal data
 * (a lead's name, for example).
 */
export function changes(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  hidden: readonly string[] = [],
): Prisma.InputJsonObject {
  const diff: Record<string, Prisma.InputJsonValue> = {};
  for (const [key, value] of Object.entries(after)) {
    if (value === undefined) continue;
    const from = comparable(before[key]);
    const to = comparable(value);
    if (JSON.stringify(from) === JSON.stringify(to)) continue;
    diff[key] =
      HIDDEN.has(key) || hidden.includes(key)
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
  // An action through an API token names the token, so it can be told from the owner's own.
  const recorded = actor.apiTokenId ? { ...diff, apiTokenId: actor.apiTokenId } : diff;
  await tx.auditLog.create({
    data: { actorId: actor.userId, action, entity, entityId, diff: recorded, ip: actor.ip },
  });
}

/** Writes one audit entry per record in a single statement, for an action on many records. */
export async function auditMany(
  tx: Prisma.TransactionClient,
  actor: Actor,
  action: string,
  entity: string,
  entries: readonly { entityId: string; diff: Prisma.InputJsonObject }[],
): Promise<void> {
  if (entries.length === 0) return;
  await tx.auditLog.createMany({
    data: entries.map(({ entityId, diff }) => ({
      actorId: actor.userId,
      action,
      entity,
      entityId,
      diff: actor.apiTokenId ? { ...diff, apiTokenId: actor.apiTokenId } : diff,
      ip: actor.ip,
    })),
  });
}
