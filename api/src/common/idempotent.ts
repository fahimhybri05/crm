import { Prisma, type PrismaClient } from '@crm/db';
import { sha256 } from '../auth/crypto.js';
import type { Actor } from './actor.js';
import { ApiError, isUniqueViolation } from './api-error.js';

/** A claim older than this, still without an answer, belongs to a request that died. */
const ABANDONED_AFTER_MS = 5 * 60_000;

/**
 * Runs a request at most once per Idempotency-Key, for changes that have no event row of their own
 * to carry the key. The same key and body get the stored answer; another body gets
 * `idempotency_key_reused`; a retry while the first request still runs gets `request_in_progress`.
 * A request that fails as a whole stores nothing, so it can be retried with the same key.
 */
export async function runOnce<T extends Prisma.InputJsonValue>(
  prisma: PrismaClient,
  operation: string,
  actor: Actor,
  idempotencyKey: string,
  body: unknown,
  run: () => Promise<T>,
): Promise<T> {
  const key = `${operation}:${actor.userId}:${idempotencyKey}`;
  const requestHash = sha256(JSON.stringify(body));
  const claim = await claimKey(prisma, key, requestHash, actor);
  if ('answer' in claim) return claim.answer as T;

  let answer: T;
  try {
    answer = await run();
  } catch (error) {
    await prisma.idempotentRequest.update({
      where: { id: claim.id },
      data: { deletedAt: new Date(), version: { increment: 1 } },
    });
    throw error;
  }
  await prisma.idempotentRequest.update({
    where: { id: claim.id },
    data: { response: answer, version: { increment: 1 } },
  });
  return answer;
}

async function claimKey(
  prisma: PrismaClient,
  key: string,
  requestHash: string,
  actor: Actor,
): Promise<{ id: string } | { answer: Prisma.JsonValue }> {
  try {
    return await prisma.idempotentRequest.create({
      data: { key, requestHash, createdById: actor.userId },
      select: { id: true },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }
  const found = await prisma.idempotentRequest.findUniqueOrThrow({ where: { key } });
  const isFailed = found.deletedAt !== null;
  if (!isFailed && found.requestHash !== requestHash) throw new ApiError('idempotency_key_reused');
  if (!isFailed && found.response !== null) return { answer: found.response };
  const isAbandoned = Date.now() - found.updatedAt.getTime() > ABANDONED_AFTER_MS;
  if (!isFailed && !isAbandoned) throw new ApiError('request_in_progress');
  // Take over a failed or abandoned claim; the version check lets only one retry win.
  const taken = await prisma.idempotentRequest.updateMany({
    where: { id: found.id, version: found.version },
    data: {
      requestHash,
      response: Prisma.DbNull,
      deletedAt: null,
      version: { increment: 1 },
    },
  });
  if (taken.count === 0) throw new ApiError('request_in_progress');
  return { id: found.id };
}
