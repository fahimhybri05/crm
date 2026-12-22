import type { Prisma } from '@crm/db';
import { z } from 'zod';

/** Messages the worker sends after the transaction that wrote them has committed. */
export const OUTBOX_TOPICS = {
  /** Email the people who handle leads that a new lead arrived. */
  leadCreated: 'lead.created',
  /** Ask the website to refresh what it shows: a page, plan or setting changed. */
  websiteChanged: 'website.changed',
} as const;

export const leadCreatedPayload = z.object({ leadId: z.uuid() });
export const websiteChangedPayload = z.object({
  paths: z.array(z.string().max(200)).max(50).describe('Website paths to refresh; empty: all'),
});

/** Writes a message in the caller's transaction: it is sent only if the change commits. */
export async function enqueue(
  tx: Prisma.TransactionClient,
  topic: (typeof OUTBOX_TOPICS)[keyof typeof OUTBOX_TOPICS],
  payload: Prisma.InputJsonObject,
): Promise<void> {
  await tx.outboxMessage.create({ data: { topic, payload } });
}
