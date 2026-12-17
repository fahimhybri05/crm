import type { Prisma, PrismaClient } from '@crm/db';
import { earnedForOrder, monthStart, type AgentRateRow, type IsoDate } from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import { SYSTEM_ACTOR } from '../common/actor.js';
import { isUniqueViolation } from '../common/api-error.js';
import { businessToday, toDate, toIsoDate } from '../common/format.js';
import { PolicyService } from '../common/policy.service.js';
import { CONFIG, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';

const BATCH = 500;
/** Service statuses in which an order has earned its agent's pay. */
export const EARNING_STATUSES = ['installed', 'disconnected'] as const;

/** The fixed key of an order's earned or clawback row; a database CHECK requires it. */
export const postingKey = (kind: 'earned' | 'clawback', orderId: string): string =>
  `agent-pay:${kind}:${orderId}`;

/** Installed orders that have not earned yet. */
export const unearnedWhere: Prisma.OrderWhereInput = {
  deletedAt: null,
  serviceStatus: { in: [...EARNING_STATUSES] },
  installDate: { not: null },
  agentLedger: { none: { kind: 'earned' } },
};

export async function loadRates(db: Prisma.TransactionClient): Promise<AgentRateRow[]> {
  const rows = await db.agentRate.findMany({
    where: { deletedAt: null },
    select: { id: true, agentId: true, productId: true, amountCents: true, effectiveFrom: true },
  });
  return rows.map((row) => ({ ...row, effectiveFrom: toIsoDate(row.effectiveFrom) }));
}

interface Posting {
  agentId: string;
  orderId: string;
  kind: 'earned' | 'clawback';
  amountCents: bigint;
  on: IsoDate;
  reason?: string;
  detail?: Prisma.InputJsonValue;
}

/**
 * Posts agent pay that follows from order history: an amount earned when an order is installed,
 * and its reversal when the provider claws it back or the order stops counting as installed.
 * Every posting has a fixed key, so several processes can run this at once and retries are safe.
 */
@Injectable()
export class AgentPayPoster {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PolicyService) private readonly policies: PolicyService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async sweep(): Promise<{ earned: number; reversed: number }> {
    return { earned: await this.earn(), reversed: await this.reverse() };
  }

  private async earn(): Promise<number> {
    const { policy } = await this.policies.current(this.prisma);
    const rates = await loadRates(this.prisma);
    let posted = 0;
    let cursor: string | undefined;
    for (;;) {
      const orders = await this.prisma.order.findMany({
        where: { ...unearnedWhere, ...(cursor && { id: { gt: cursor } }) },
        orderBy: { id: 'asc' },
        take: BATCH,
        select: {
          id: true,
          agentId: true,
          installDate: true,
          lines: { where: { deletedAt: null }, select: { productId: true, quantity: true } },
        },
      });
      for (const order of orders) {
        if (!order.installDate || order.lines.length === 0) continue;
        const installDate = toIsoDate(order.installDate);
        const result = earnedForOrder(rates, order.agentId, installDate, order.lines);
        if (!result.ok) continue;
        const done = await this.post(policy.version, {
          agentId: order.agentId,
          orderId: order.id,
          kind: 'earned',
          amountCents: result.amountCents,
          on: installDate,
          detail: result.lines as unknown as Prisma.InputJsonValue,
        });
        if (done) posted += 1;
      }
      cursor = orders.at(-1)?.id;
      if (orders.length < BATCH) return posted;
    }
  }

  private async reverse(): Promise<number> {
    const { today, policy } = await this.policies.current(this.prisma);
    const deduct = policy.config.agentCommission.clawback === 'deduct';
    let posted = 0;
    let cursor: string | undefined;
    for (;;) {
      const orders = await this.prisma.order.findMany({
        where: {
          agentLedger: { some: { kind: 'earned' }, none: { kind: 'clawback' } },
          OR: [
            { deletedAt: { not: null } },
            { serviceStatus: { notIn: [...EARNING_STATUSES] } },
            ...(deduct ? [{ commissionStatus: 'clawed_back' as const }] : []),
          ],
          ...(cursor && { id: { gt: cursor } }),
        },
        orderBy: { id: 'asc' },
        take: BATCH,
        select: {
          id: true,
          deletedAt: true,
          serviceStatus: true,
          agentLedger: {
            where: { kind: 'earned' },
            select: { agentId: true, amountCents: true },
          },
          payoutEvents: {
            where: { toStatus: 'clawed_back' },
            orderBy: { occurredAt: 'desc' },
            take: 1,
            select: { occurredAt: true },
          },
        },
      });
      for (const order of orders) {
        const earned = order.agentLedger[0];
        if (!earned) continue;
        const stillEarning =
          order.deletedAt === null &&
          (EARNING_STATUSES as readonly string[]).includes(order.serviceStatus);
        const clawedBackAt = order.payoutEvents[0]?.occurredAt;
        const on =
          stillEarning && clawedBackAt
            ? businessToday(this.config.businessTimeZone, clawedBackAt)
            : today;
        const done = await this.post(policy.version, {
          agentId: earned.agentId,
          orderId: order.id,
          kind: 'clawback',
          amountCents: -earned.amountCents,
          on,
          reason: stillEarning
            ? 'The provider clawed back the commission'
            : 'The order no longer counts as installed',
        });
        if (done) posted += 1;
      }
      cursor = orders.at(-1)?.id;
      if (orders.length < BATCH) return posted;
    }
  }

  /** Returns false when another process posted the same row first. */
  private async post(policyVersion: number, posting: Posting): Promise<boolean> {
    try {
      await this.prisma.agentLedgerEntry.create({
        data: {
          agentId: posting.agentId,
          orderId: posting.orderId,
          kind: posting.kind,
          amountCents: posting.amountCents,
          period: toDate(monthStart(posting.on)),
          occurredOn: toDate(posting.on),
          reason: posting.reason ?? null,
          ...(posting.detail !== undefined && { detail: posting.detail }),
          policyVersion,
          idempotencyKey: postingKey(posting.kind, posting.orderId),
          createdById: SYSTEM_ACTOR.userId,
        },
      });
      return true;
    } catch (error) {
      if (isUniqueViolation(error)) return false;
      throw error;
    }
  }
}
