import type { PrismaClient } from '@crm/db';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { CONFIG, MAILER, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { BadPayload, Notifier, type Outcome } from '../notifications/notifier.js';
import { loadSiteSettings } from '../website/site-settings.js';
import type { Email, Mailer } from './mailer.js';
import { leadCreatedPayload, OUTBOX_TOPICS, websiteChangedPayload } from './outbox.js';

export const MAX_ATTEMPTS = 5;
/** How long a claimed message stays with one worker before another may try it. */
const CLAIM_MS = 5 * 60_000;
const PER_PASS = 50;

/** A message that can never be sent, such as an unknown topic: it fails at once. */
class Undeliverable extends Error {}

/**
 * Sends outbox messages after their transaction committed (CLAUDE.md rule 2). Delivery is at least
 * once: a worker that stops between sending and recording may send a message twice.
 */
@Injectable()
export class OutboxRelay {
  private readonly logger = new Logger(OutboxRelay.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(MAILER) private readonly mailer: Mailer | null,
    @Inject(Notifier) private readonly notifier: Notifier,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  /** Sends what is due, a bounded number per pass. Returns how many messages were handled. */
  async relay(): Promise<number> {
    // A worker that died mid-send leaves its claim behind. After the last attempt it is failed,
    // not claimed again forever.
    await this.prisma.outboxMessage.updateMany({
      where: {
        status: 'pending',
        attempts: { gte: MAX_ATTEMPTS },
        nextAttemptAt: { lte: new Date() },
      },
      data: { status: 'failed', lastError: 'Stopped during the last attempt' },
    });
    const due = await this.prisma.outboxMessage.findMany({
      where: {
        status: 'pending',
        attempts: { lt: MAX_ATTEMPTS },
        nextAttemptAt: { lte: new Date() },
      },
      orderBy: { createdAt: 'asc' },
      take: PER_PASS,
      select: { id: true, attempts: true },
    });
    let handled = 0;
    for (const message of due) {
      if (await this.handle(message.id, message.attempts)) handled += 1;
    }
    return handled;
  }

  private async handle(id: string, attempts: number): Promise<boolean> {
    const now = new Date();
    // The claim: only the worker whose update matched sends the message.
    const { count } = await this.prisma.outboxMessage.updateMany({
      where: {
        id,
        status: 'pending',
        attempts: { equals: attempts, lt: MAX_ATTEMPTS },
        nextAttemptAt: { lte: now },
      },
      data: { attempts: { increment: 1 }, nextAttemptAt: new Date(now.getTime() + CLAIM_MS) },
    });
    if (count === 0) return false;
    const message = await this.prisma.outboxMessage.findUniqueOrThrow({ where: { id } });
    const attempt = attempts + 1;
    try {
      const outcome = await this.deliver(message.topic, message.payload);
      // Matched on this attempt, so a slow send whose claim ran out cannot be recorded twice.
      await this.prisma.outboxMessage.updateMany({
        where: { id, attempts: attempt },
        data: {
          status: outcome.status,
          publishedAt: new Date(),
          lastError: outcome.status === 'skipped' ? outcome.reason : null,
        },
      });
    } catch (error) {
      const reason = errorReason(error);
      const final =
        error instanceof Undeliverable || error instanceof BadPayload || attempt >= MAX_ATTEMPTS;
      this.logger.error(`Outbox ${message.topic} ${id} failed on attempt ${attempt}: ${reason}`);
      await this.prisma.outboxMessage.updateMany({
        where: { id, attempts: attempt },
        data: {
          status: final ? 'failed' : 'pending',
          lastError: reason,
          // Waits 1, 2, 4, then 8 minutes before the next attempt.
          nextAttemptAt: new Date(Date.now() + 2 ** (attempt - 1) * 60_000),
        },
      });
    }
    return true;
  }

  private async deliver(topic: string, payload: unknown): Promise<Outcome> {
    switch (topic) {
      case OUTBOX_TOPICS.leadCreated:
        return this.leadCreated(payload);
      case OUTBOX_TOPICS.websiteChanged:
        return this.websiteChanged(payload);
      default: {
        const outcome = await this.notifier.deliver(topic, payload);
        if (!outcome) throw new Undeliverable(`Unknown topic ${topic}`);
        return outcome;
      }
    }
  }

  private async leadCreated(payload: unknown): Promise<Outcome> {
    const parsed = leadCreatedPayload.safeParse(payload);
    if (!parsed.success) throw new Undeliverable('The payload is not valid');
    if (!this.mailer) return { status: 'skipped', reason: 'No mail server is set (SMTP_HOST)' };
    const lead = await this.prisma.lead.findUnique({
      where: { id: parsed.data.leadId },
      select: {
        id: true,
        channel: true,
        serviceInterest: true,
        duplicateOfId: true,
        deletedAt: true,
      },
    });
    if (!lead || lead.deletedAt) return { status: 'skipped', reason: 'The lead no longer exists' };
    const to = await this.leadRecipients();
    if (to.length === 0) return { status: 'skipped', reason: 'Nobody is set to receive leads' };
    await this.mailer.send(this.leadEmail(lead, to));
    return { status: 'sent' };
  }

  /** Tells the website to drop its cached copies, so a saved change shows at once. */
  private async websiteChanged(payload: unknown): Promise<Outcome> {
    const parsed = websiteChangedPayload.safeParse(payload);
    if (!parsed.success) throw new Undeliverable('The payload is not valid');
    const target = this.config.websiteRevalidate;
    if (!target) {
      return { status: 'skipped', reason: 'No website to refresh (WEBSITE_REVALIDATE_URL)' };
    }
    const response = await fetch(target.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-revalidate-secret': target.secret },
      body: JSON.stringify(parsed.data),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`The website answered ${response.status}`);
    return { status: 'sent' };
  }

  /**
   * The addresses in Website settings, or else every active user who manages users and has not
   * switched the new-lead email off.
   */
  private async leadRecipients(): Promise<string[]> {
    const { settings } = await loadSiteSettings(this.prisma, { strict: false });
    if (settings.leadForm.notifyEmails.length > 0) return settings.leadForm.notifyEmails;
    const owners = await this.notifications.recipients(this.prisma, 'lead_created');
    return owners.map((owner) => owner.email);
  }

  /** Holds no contact details: the link opens the lead for those allowed to see it. */
  private leadEmail(
    lead: {
      id: string;
      channel: string;
      serviceInterest: string | null;
      duplicateOfId: string | null;
    },
    to: string[],
  ): Email {
    const link = `${this.config.adminOrigins[0]}/leads/${lead.id}`;
    const lines = [
      `A new lead arrived from the ${lead.channel === 'website' ? 'website' : 'CRM'}.`,
      '',
      `Service: ${lead.serviceInterest ?? 'Not given'}`,
      ...(lead.duplicateOfId ? ['', 'This may be a duplicate of an earlier lead.'] : []),
      '',
      `Open it: ${link}`,
    ];
    return { to, subject: 'New lead in the CRM', text: lines.join('\n') };
  }
}

/**
 * Why a send failed, for the outbox row and the log. Mail server replies can quote the
 * recipients, so addresses are removed.
 */
function errorReason(error: unknown): string {
  if (!(error instanceof Error)) return 'Unknown error';
  return error.message.replace(/[^\s<>"']+@[^\s<>"']+/g, '<address>').slice(0, 2000);
}
