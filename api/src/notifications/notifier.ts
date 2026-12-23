import type { PrismaClient } from '@crm/db';
import { installDigestDue, type IsoDate } from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import {
  addDays,
  businessDayStart,
  businessHour,
  businessToday,
  toDate,
  toIsoDate,
} from '../common/format.js';
import { PolicyService } from '../common/policy.service.js';
import { scopedOrders } from '../common/scope.js';
import { CONFIG, MAILER, PRISMA } from '../common/tokens.js';
import { seesOrder } from '../common/user-access.js';
import type { Config } from '../config.js';
import type { Email, Mailer } from '../outbox/mailer.js';
import {
  enqueue,
  installDigestPayload,
  applicantCreatedPayload,
  leadAssignedPayload,
  OUTBOX_TOPICS,
  payoutPaidPayload,
  statusChangedPayload,
} from '../outbox/outbox.js';
import { loadSiteSettings } from '../website/site-settings.js';
import { NotificationsService, type Recipient } from './notifications.service.js';

/** What a delivery came to: sent, or skipped with the reason shown in the outbox list. */
export type Outcome = { status: 'sent' } | { status: 'skipped'; reason: string };

/** The payload of a message cannot be read: retrying would not help. */
export class BadPayload extends Error {}

const OPEN_STAGES = ['booked', 'scheduled'] as const;
/** More than this many installs in one email: the rest are counted and the link shows them all. */
const DIGEST_LIST_LIMIT = 50;

const skipped = (reason: string): Outcome => ({ status: 'skipped', reason });

const longDate = (date: IsoDate): string =>
  new Intl.DateTimeFormat('en-CA', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(toDate(date));

const monthName = (date: Date): string =>
  new Intl.DateTimeFormat('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    date,
  );

/** Formats cents without passing through a float: whole units and cents are split as bigints. */
function money(cents: bigint, currency: string): string {
  const sign = cents < 0n ? '-' : '';
  const abs = cents < 0n ? -cents : cents;
  const units = new Intl.NumberFormat('en-CA').format(abs / 100n);
  const rest = (abs % 100n).toString().padStart(2, '0');
  const symbol = currency === 'CAD' || currency === 'USD' ? '$' : `${currency} `;
  return `${sign}${symbol}${units}.${rest}`;
}

/**
 * The notification emails (spec §15, Phase 2, item 2; ADR 0011). Each one says what happened and links to the CRM.
 * None holds a customer's name, phone, email or address: the link opens the record for those
 * allowed to see it. Who receives an email is worked out when it is sent, so a user switched off,
 * deactivated or moved off the order in the meantime gets nothing.
 */
@Injectable()
export class Notifier {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(MAILER) private readonly mailer: Mailer | null,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
    @Inject(PolicyService) private readonly policies: PolicyService,
  ) {}

  /** Whether the install-tomorrow digest should go out now: from the hour in Business rules. */
  async digestDue(now = new Date()): Promise<boolean> {
    const { policy } = await this.policies.current(this.prisma);
    return installDigestDue(
      businessHour(this.config.businessTimeZone, now),
      policy.config.notifications.installDigestHour,
    );
  }

  /**
   * Queues one digest per user who has orders to install tomorrow, in one transaction. A user
   * whose digest for that date was already queued today is skipped, so a retried run never sends
   * a second copy.
   * Returns how many were queued.
   */
  async queueInstallDigests(now = new Date()): Promise<number> {
    const timeZone = this.config.businessTimeZone;
    const today = businessToday(timeZone, now);
    const date = addDays(today, 1);
    return this.prisma.$transaction(async (tx) => {
      // At most one row per user a day, so reading today's digests stays small.
      const earlier = await tx.outboxMessage.findMany({
        where: {
          topic: OUTBOX_TOPICS.installDigest,
          createdAt: { gte: businessDayStart(today, timeZone) },
        },
        select: { payload: true },
      });
      const done = new Set(
        earlier.flatMap(({ payload }) => {
          const parsed = installDigestPayload.safeParse(payload);
          return parsed.success && parsed.data.date === date ? [parsed.data.userId] : [];
        }),
      );
      const users = (await this.notifications.recipients(tx, 'install_digest')).filter(
        (user) => !done.has(user.id),
      );
      if (users.length === 0) return 0;
      const open = {
        deletedAt: null,
        serviceStatus: { in: [...OPEN_STAGES] },
        installDate: toDate(date),
      };
      const [total, byAgent, byEmployee] = await Promise.all([
        tx.order.count({ where: open }),
        tx.order.groupBy({ by: ['agentId'], where: open, _count: { _all: true } }),
        tx.order.groupBy({ by: ['assignedEmployeeId'], where: open, _count: { _all: true } }),
      ]);
      const agentCounts = new Map(byAgent.map((row) => [row.agentId, row._count._all]));
      const employeeCounts = new Map(
        byEmployee.map((row) => [row.assignedEmployeeId, row._count._all]),
      );
      const countFor = (user: Recipient): number => {
        const { scope } = user.access;
        if (scope.kind === 'all') return total;
        if (scope.kind === 'assigned') return employeeCounts.get(scope.userId) ?? 0;
        return scope.agentId ? (agentCounts.get(scope.agentId) ?? 0) : 0;
      };
      let queued = 0;
      for (const user of users) {
        if (countFor(user) === 0) continue;
        await enqueue(tx, OUTBOX_TOPICS.installDigest, { userId: user.id, date });
        queued += 1;
      }
      return queued;
    });
  }

  async deliver(topic: string, payload: unknown): Promise<Outcome | null> {
    switch (topic) {
      case OUTBOX_TOPICS.installDigest:
        return this.installDigest(payload);
      case OUTBOX_TOPICS.statusChanged:
        return this.statusChanged(payload);
      case OUTBOX_TOPICS.payoutPaid:
        return this.payoutPaid(payload);
      case OUTBOX_TOPICS.leadAssigned:
        return this.leadAssigned(payload);
      case OUTBOX_TOPICS.applicantCreated:
        return this.applicantCreated(payload);
      default:
        return null;
    }
  }

  private installsOn(user: Recipient, date: IsoDate) {
    return {
      AND: [
        scopedOrders(user.access),
        { deletedAt: null, serviceStatus: { in: [...OPEN_STAGES] }, installDate: toDate(date) },
      ],
    };
  }

  private async installDigest(payload: unknown): Promise<Outcome> {
    const { userId, date } = parse(installDigestPayload, payload);
    if (!this.mailer) return skipped('No mail server is set (SMTP_HOST)');
    const [user] = await this.notifications.recipients(this.prisma, 'install_digest', [userId]);
    if (!user) return skipped('The user no longer receives this email');
    const where = this.installsOn(user, date);
    const [total, orders] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: [{ agent: { code: 'asc' } }, { id: 'asc' }],
        take: DIGEST_LIST_LIMIT,
        select: {
          orderNumber: true,
          agent: { select: { code: true } },
          status: { select: { name: true } },
          lines: {
            where: { deletedAt: null },
            orderBy: [{ isBase: 'desc' }, { id: 'asc' }],
            select: { product: { select: { name: true } } },
          },
        },
      }),
    ]);
    if (total === 0) return skipped(`No installs are left for ${date}`);
    const lines = orders.map((order) => {
      const products = order.lines.map((line) => line.product.name).join(', ') || 'No products';
      const number = order.orderNumber ? `Order ${order.orderNumber}` : 'Order without a number';
      return `- ${number}: ${products}. Agent ${order.agent.code}. ${order.status?.name ?? ''}`.trim();
    });
    const more = total - orders.length;
    await this.mailer.send({
      to: [user.email],
      subject: `${total} ${total === 1 ? 'install' : 'installs'} tomorrow, ${longDate(date)}`,
      text: [
        `${total === 1 ? 'One order is' : `${total} orders are`} booked to install on ${longDate(date)}.`,
        '',
        ...lines,
        ...(more > 0 ? ['', `And ${more} more.`] : []),
        '',
        `See them all: ${this.notifications.link('/installs?range=tomorrow')}`,
        '',
        'You get this email because installs tomorrow include orders you can see. Switch it off under Your account.',
      ].join('\n'),
    });
    return { status: 'sent' };
  }

  private async statusChanged(payload: unknown): Promise<Outcome> {
    const { eventId } = parse(statusChangedPayload, payload);
    if (!this.mailer) return skipped('No mail server is set (SMTP_HOST)');
    const event = await this.prisma.serviceEvent.findUnique({
      where: { id: eventId },
      select: {
        createdById: true,
        occurredAt: true,
        fromStatusRef: { select: { name: true } },
        toStatusRef: { select: { name: true } },
        order: {
          select: {
            id: true,
            orderNumber: true,
            agentId: true,
            assignedEmployeeId: true,
            deletedAt: true,
          },
        },
      },
    });
    if (!event || event.order.deletedAt) return skipped('The order no longer exists');
    const { order } = event;
    const agentLogins = await this.prisma.user.findMany({
      where: { agentId: order.agentId },
      select: { id: true },
    });
    const candidates = [
      ...agentLogins.map((login) => login.id),
      ...(order.assignedEmployeeId ? [order.assignedEmployeeId] : []),
    ].filter((id) => id !== event.createdById);
    const to = (
      await this.notifications.recipients(this.prisma, 'status_changed', candidates)
    ).filter((user) => seesOrder(user.access, order));
    if (to.length === 0) return skipped('Nobody else on this order receives this email');
    const toName = event.toStatusRef?.name ?? 'a new status';
    const number = order.orderNumber ? `Order ${order.orderNumber}` : 'An order without a number';
    await this.sendEach(to, {
      subject: `Order status changed to ${toName}`,
      text: [
        `${number} moved ${event.fromStatusRef ? `from ${event.fromStatusRef.name} ` : ''}to ${toName}.`,
        '',
        `Open it: ${this.notifications.link(`/orders/${order.id}`)}`,
        '',
        'You get this email for orders you sold or are assigned to. Switch it off under Your account.',
      ].join('\n'),
    });
    return { status: 'sent' };
  }

  private async payoutPaid(payload: unknown): Promise<Outcome> {
    const { payoutId } = parse(payoutPaidPayload, payload);
    if (!this.mailer) return skipped('No mail server is set (SMTP_HOST)');
    const payout = await this.prisma.agentPayout.findUnique({
      where: { id: payoutId },
      select: {
        agentId: true,
        month: true,
        paidCents: true,
        currency: true,
        paidOn: true,
        deletedAt: true,
      },
    });
    if (!payout || payout.deletedAt) return skipped('The payout was unmarked');
    const logins = await this.prisma.user.findMany({
      where: { agentId: payout.agentId },
      select: { id: true },
    });
    const to = await this.notifications.recipients(
      this.prisma,
      'payout_paid',
      logins.map((login) => login.id),
    );
    if (to.length === 0) return skipped('The agent has no login that receives this email');
    const month = monthName(payout.month);
    await this.sendEach(to, {
      subject: `Your payout for ${month} was paid`,
      text: [
        `Your payout for ${month} was marked paid: ${money(payout.paidCents, payout.currency)}, on ${longDate(toIsoDate(payout.paidOn))}.`,
        '',
        `See the statement: ${this.notifications.link(`/agent-pay/${payout.agentId}`)}`,
        '',
        'Switch this email off under Your account.',
      ].join('\n'),
    });
    return { status: 'sent' };
  }

  private async leadAssigned(payload: unknown): Promise<Outcome> {
    const { leadId, userId } = parse(leadAssignedPayload, payload);
    if (!this.mailer) return skipped('No mail server is set (SMTP_HOST)');
    const lead = await this.prisma.lead.findUnique({
      where: { id: leadId },
      select: { assignedUserId: true, serviceInterest: true, followUpOn: true, deletedAt: true },
    });
    if (!lead || lead.deletedAt) return skipped('The lead no longer exists');
    if (lead.assignedUserId !== userId) return skipped('The lead was assigned to someone else');
    const [user] = await this.notifications.recipients(this.prisma, 'lead_assigned', [userId]);
    if (!user) return skipped('The user no longer receives this email');
    const service = await this.serviceLabel(lead.serviceInterest);
    await this.mailer.send({
      to: [user.email],
      subject: 'A lead was assigned to you',
      text: [
        'A lead was assigned to you in the CRM.',
        '',
        ...(service ? [`Service: ${service}`] : []),
        ...(lead.followUpOn ? [`Follow up on: ${longDate(toIsoDate(lead.followUpOn))}`] : []),
        '',
        `Open it: ${this.notifications.link(`/leads/${leadId}`)}`,
        '',
        'Switch this email off under Your account.',
      ].join('\n'),
    });
    return { status: 'sent' };
  }

  /** Holds no applicant details: the link opens the application for those allowed to see it. */
  private async applicantCreated(payload: unknown): Promise<Outcome> {
    const { applicationId } = parse(applicantCreatedPayload, payload);
    if (!this.mailer) return skipped('No mail server is set (SMTP_HOST)');
    const application = await this.prisma.agentApplication.findUnique({
      where: { id: applicationId },
      select: { deletedAt: true, purgedAt: true },
    });
    if (!application || application.deletedAt || application.purgedAt) {
      return skipped('The application no longer exists');
    }
    const to = await this.notifications.recipients(this.prisma, 'applicant_created');
    if (to.length === 0) return skipped('Nobody receives new applications');
    await this.sendEach(to, {
      subject: 'New agent application in the CRM',
      text: [
        'Someone applied to become an agent through the website.',
        '',
        `Open it: ${this.notifications.link(`/applicants/${applicationId}`)}`,
        '',
        'Switch this email off under Your account.',
      ].join('\n'),
    });
    return { status: 'sent' };
  }

  /**
   * One email per recipient, so nobody sees another user's address. Delivery stays at least
   * once: a failure part way sends the whole message again on the next attempt.
   */
  private async sendEach(to: readonly Recipient[], email: Omit<Email, 'to'>): Promise<void> {
    for (const user of to) await this.mailer?.send({ ...email, to: [user.email] });
  }

  /**
   * The label of a service code from the lead form. Leads typed in the CRM may hold free text,
   * which could be personal data, so anything that is not a known code is left out.
   */
  private async serviceLabel(code: string | null): Promise<string | null> {
    if (!code) return null;
    const { settings } = await loadSiteSettings(this.prisma, { strict: false });
    return settings.leadForm.services.find((item) => item.code === code)?.label ?? null;
  }
}

function parse<T>(
  schema: { safeParse(value: unknown): { success: boolean; data?: T } },
  value: unknown,
): T {
  const result = schema.safeParse(value);
  if (!result.success || result.data === undefined)
    throw new BadPayload('The payload is not valid');
  return result.data;
}
