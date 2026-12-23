import type { Prisma } from '@crm/db';
import { z } from 'zod';

/** Messages the worker sends after the transaction that wrote them has committed. */
export const OUTBOX_TOPICS = {
  /** Email the people who handle leads that a new lead arrived. */
  leadCreated: 'lead.created',
  /** Ask the website to refresh what it shows: a page, plan or setting changed. */
  websiteChanged: 'website.changed',
  /** Email one user the orders to install on a date. */
  installDigest: 'notify.install_digest',
  /** Email the order's agent and assigned employee that its status changed. */
  statusChanged: 'notify.status_changed',
  /** Email an agent that their monthly payout was marked paid. */
  payoutPaid: 'notify.payout_paid',
  /** Email a user that a lead was assigned to them. */
  leadAssigned: 'notify.lead_assigned',
  /** Email those who handle agent applications that one arrived. */
  applicantCreated: 'notify.applicant_created',
} as const;

export const leadCreatedPayload = z.object({ leadId: z.uuid() });
export const installDigestPayload = z.object({ userId: z.uuid(), date: z.iso.date() });
export const statusChangedPayload = z.object({ eventId: z.uuid() });
export const payoutPaidPayload = z.object({ payoutId: z.uuid() });
export const leadAssignedPayload = z.object({ leadId: z.uuid(), userId: z.uuid() });
export const applicantCreatedPayload = z.object({ applicationId: z.uuid() });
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
