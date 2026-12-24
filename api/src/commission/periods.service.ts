import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import { addMonths, monthStart, type IsoMonth } from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import { stringify } from 'csv-stringify/sync';
import { can, type Actor } from '../common/actor.js';
import { ApiError, invalid, isUniqueViolation } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { safeCell } from '../common/csv.js';
import { businessToday, formatCents, toDate, toIsoDate } from '../common/format.js';
import { runOnce } from '../common/idempotent.js';
import { payAgents } from '../common/scope.js';
import { CONFIG, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';
import { CommissionEngine, monthOrderWhere } from './engine.js';
import { enqueue, OUTBOX_TOPICS } from '../outbox/outbox.js';

type Api = (typeof api)['commission'];
type Req<K extends keyof Api> = RequestOf<Api[K]>;
type Res<K extends keyof Api> = ResponseOf<Api[K]>;
type Payout = NonNullable<Res<'payouts'>['items'][number]['payout']>;

const cents = (value: bigint | null | undefined): number => Number(value ?? 0n);
const toMonth = (date: Date): IsoMonth => toIsoDate(date).slice(0, 7);
const at = (value: IsoMonth): Date => toDate(monthStart(value));
const payoutKey = (agentId: string, value: IsoMonth): string => `${agentId}|${value}`;

const payoutInclude = { agent: { select: { id: true, displayName: true } } } as const;
type PayoutRow = Prisma.AgentPayoutGetPayload<{ include: typeof payoutInclude }>;

/** Month close and reopen, and agent payouts with their snapshots (spec §7.6, ADR 0008). */
@Injectable()
export class PeriodsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CommissionEngine) private readonly engine: CommissionEngine,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /**
   * Brings every order of the month up to date in its own transaction, as the worker does, so no
   * order row stays locked for the whole close. The freeze is one short transaction that locks the
   * month and refuses if anything changed meanwhile.
   */
  async closeMonth({ params, body }: Req<'closeMonth'>, actor: Actor): Promise<Res<'closeMonth'>> {
    const value = params.month;
    await this.ensureOpenPeriod(value, actor);
    if (!(await this.engine.syncMonth(value))) throw busy();
    return this.prisma.$transaction(
      async (tx) => {
        const period = await lockPeriod(tx, value, 'open');
        if (!period) throw new ApiError('commission_month_closed');
        const unsynced = await tx.order.count({
          where: {
            AND: [
              monthOrderWhere(value),
              {
                OR: [
                  { commissionSyncedVersion: null },
                  { commissionSyncedVersion: { lt: tx.order.fields.version } },
                ],
              },
            ],
          },
        });
        if (unsynced > 0) throw busy();
        const context = await this.engine.loadContext(tx);
        const finalTier = await this.engine.tierOf(tx, context, value);
        const range = { gte: at(value), lt: at(addMonths(value, 1)) };
        const offTier = await tx.commissionLine.count({
          where: {
            OR: [{ month: range, earnedMonth: null }, { earnedMonth: range }],
            layer: 'dealer',
            kind: 'earn',
            reversedBy: { is: null },
            tier: { not: finalTier },
          },
        });
        if (offTier > 0) throw busy();
        await tx.commissionPeriod.update({
          where: { id: period.id },
          data: {
            status: 'closed',
            finalTier,
            closedAt: new Date(),
            closedById: actor.userId,
            needsSync: false,
          },
        });
        await audit(tx, actor, 'commission.month_closed', 'commission_month', value, {
          finalTier,
          ...(body.reason && { reason: body.reason }),
        });
        return { month: value, status: 'closed' as const, finalTier };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  /** The month's row, created open if missing, so the freeze can lock it. */
  private async ensureOpenPeriod(value: IsoMonth, actor: Actor): Promise<void> {
    const period = await this.prisma.commissionPeriod.findUnique({ where: { month: at(value) } });
    if (period?.status === 'closed') throw new ApiError('commission_month_closed');
    if (period) return;
    try {
      await this.prisma.commissionPeriod.create({
        data: { month: at(value), createdById: actor.userId },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }

  reopenMonth({ params, body }: Req<'reopenMonth'>, actor: Actor): Promise<Res<'reopenMonth'>> {
    const value = params.month;
    return this.prisma.$transaction(async (tx) => {
      const period = await tx.commissionPeriod.findUnique({ where: { month: at(value) } });
      if (period?.status !== 'closed') return { month: value, status: 'open' as const };
      const paid = await tx.agentPayout.count({ where: { month: at(value), deletedAt: null } });
      if (paid > 0) throw new ApiError('commission_month_paid');
      const { count } = await tx.commissionPeriod.updateMany({
        where: { id: period.id, version: period.version },
        data: {
          status: 'open',
          finalTier: null,
          closedAt: null,
          closedById: null,
          // The tier follows the install count again.
          needsSync: true,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw new ApiError('version_conflict');
      await audit(tx, actor, 'commission.month_reopened', 'commission_month', value, {
        finalTier: period.finalTier,
        reason: body.reason,
      });
      return { month: value, status: 'open' as const };
    });
  }

  async payouts({ params }: Req<'payouts'>, actor: Actor): Promise<Res<'payouts'>> {
    return this.monthPayouts(this.prisma, params.month, actor);
  }

  async markPaid(
    { body }: Req<'markPaid'>,
    actor: Actor,
    idempotencyKey: string,
  ): Promise<Res<'markPaid'>> {
    if (body.paidOn > businessToday(this.config.businessTimeZone)) {
      throw invalid('paidOn', 'Cannot be in the future');
    }
    try {
      return await runOnce(this.prisma, 'payout', actor, idempotencyKey, body, () =>
        this.prisma.$transaction(async (tx) => {
          // Locks the month, so a reopen waits for this payout and then refuses.
          if (!(await lockPeriod(tx, body.month, 'closed'))) {
            throw new ApiError('commission_month_open');
          }
          const agent = await tx.agent.findFirst({
            where: { id: body.agentId, deletedAt: null },
            select: { id: true },
          });
          if (!agent) throw new ApiError('invalid_reference');
          const snapshot = await lineSnapshot(tx, body.agentId, body.month);
          const row = await tx.agentPayout.create({
            data: {
              agentId: body.agentId,
              month: at(body.month),
              owedCents: BigInt(snapshot.owedCents),
              paidCents: BigInt(body.paidCents),
              paidOn: toDate(body.paidOn),
              method: body.method ?? null,
              reference: body.reference ?? null,
              note: body.note ?? null,
              snapshot,
              liveKey: payoutKey(body.agentId, body.month),
              createdById: actor.userId,
            },
            include: payoutInclude,
          });
          await enqueue(tx, OUTBOX_TOPICS.payoutPaid, { payoutId: row.id });
          await audit(tx, actor, 'commission.payout_marked', 'agent', body.agentId, {
            payoutId: row.id,
            month: body.month,
            owedCents: snapshot.owedCents,
            paidCents: body.paidCents,
          });
          const user = await tx.user.findUnique({
            where: { id: actor.userId },
            select: { displayName: true },
          });
          return viewPayout(row, user?.displayName ?? '');
        }),
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ApiError('already_exists', 'This month is already marked paid for the agent.');
      }
      throw error;
    }
  }

  unmarkPaid(
    { params, body }: Req<'unmarkPaid'>,
    version: number,
    actor: Actor,
  ): Promise<Res<'unmarkPaid'>> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.agentPayout.findFirst({
        where: { id: params.id, deletedAt: null },
      });
      if (!current) throw new ApiError('not_found');
      const { count } = await tx.agentPayout.updateMany({
        where: { id: current.id, version, deletedAt: null },
        data: {
          deletedAt: new Date(),
          liveKey: null,
          unmarkReason: body.reason,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw new ApiError('version_conflict');
      await audit(tx, actor, 'commission.payout_unmarked', 'agent', current.agentId, {
        payoutId: current.id,
        month: toMonth(current.month),
        paidCents: cents(current.paidCents),
        reason: body.reason,
      });
      return { id: current.id, version: version + 1 };
    });
  }

  async agentReportCsv({ query }: Req<'agentReport'>, actor: Actor): Promise<string> {
    const { items } = await this.monthPayouts(this.prisma, query.month, actor);
    const header = [
      'Agent',
      'Month',
      'Product',
      'Units',
      'Amount',
      'Owed',
      'Paid',
      'Paid on',
      'Variance',
    ];
    const agentName = (item: (typeof items)[number]) =>
      safeCell(item.inactive ? `${item.agent.name} (inactive)` : item.agent.name);
    const rows = items.flatMap((item) => [
      ...item.products.map((product) => [
        agentName(item),
        query.month,
        safeCell(product.product.name),
        String(product.units),
        formatCents(product.amountCents),
        '',
        '',
        '',
        '',
      ]),
      [
        agentName(item),
        query.month,
        'Total',
        String(item.products.reduce((sum, product) => sum + product.units, 0)),
        formatCents(item.owedCents),
        formatCents(item.owedCents),
        item.payout ? formatCents(item.payout.paidCents) : '',
        item.payout?.paidOn ?? '',
        item.varianceCents === null ? '' : formatCents(item.varianceCents),
      ],
    ]);
    await audit(this.prisma, actor, 'commission.agent_report_exported', 'report', 'agents.csv', {
      month: query.month,
      agents: items.length,
    });
    return stringify([header, ...rows], { bom: true });
  }

  /** Each agent's lines of the month, what they add up to now, and the payout if marked. */
  private async monthPayouts(
    db: Prisma.TransactionClient,
    value: IsoMonth,
    actor: Actor,
  ): Promise<Res<'payouts'>> {
    const agentWhere: Prisma.AgentWhereInput = {
      AND: [
        payAgents(actor),
        can(actor, 'payouts.view') ? {} : { id: actor.agentId ?? { in: [] } },
      ],
    };
    const [period, totals, payouts] = await Promise.all([
      db.commissionPeriod.findUnique({ where: { month: at(value) }, select: { status: true } }),
      db.commissionLine.groupBy({
        by: ['agentId', 'productId', 'kind'],
        where: { layer: 'agent', month: at(value), agent: agentWhere },
        _sum: { amountCents: true, quantity: true },
      }),
      db.agentPayout.findMany({
        where: { month: at(value), deletedAt: null, agent: agentWhere },
        include: payoutInclude,
      }),
    ]);
    const agentIds = [
      ...new Set([...totals.map((row) => row.agentId), ...payouts.map((p) => p.agentId)]),
    ];
    const productIds = [
      ...new Set(totals.flatMap((row) => (row.productId ? [row.productId] : []))),
    ];
    const [agents, products, users] = await Promise.all([
      db.agent.findMany({
        where: { id: { in: agentIds } },
        orderBy: { code: 'asc' },
        select: { id: true, displayName: true, active: true, deletedAt: true },
      }),
      db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true } }),
      db.user.findMany({
        where: { id: { in: [...new Set(payouts.map((p) => p.createdById))] } },
        select: { id: true, displayName: true },
      }),
    ]);
    const productName = new Map(products.map((product) => [product.id, product.name]));
    const userName = new Map(users.map((user) => [user.id, user.displayName]));
    return {
      month: value,
      status: period?.status ?? 'open',
      items: agents.map((agent) => {
        const rows = totals.filter((row) => row.agentId === agent.id);
        const byProduct = new Map<string, { units: number; amountCents: number }>();
        for (const row of rows) {
          if (!row.productId) continue;
          const total = byProduct.get(row.productId) ?? { units: 0, amountCents: 0 };
          const quantity = row._sum.quantity ?? 0;
          total.units += row.kind === 'earn' ? quantity : row.kind === 'adjustment' ? 0 : -quantity;
          total.amountCents += cents(row._sum.amountCents);
          byProduct.set(row.productId, total);
        }
        const owedCents = rows.reduce((sum, row) => sum + cents(row._sum.amountCents), 0);
        const found = payouts.find((payout) => payout.agentId === agent.id);
        const payout = found ? viewPayout(found, userName.get(found.createdById) ?? '') : null;
        return {
          agent: { id: agent.id, name: agent.displayName },
          inactive: !agent.active || agent.deletedAt !== null,
          owedCents,
          products: [...byProduct].map(([productId, total]) => ({
            product: { id: productId, name: productName.get(productId) ?? '' },
            ...total,
          })),
          payout,
          varianceCents: payout ? owedCents - payout.paidCents : null,
        };
      }),
    };
  }
}

/** The agent's lines that count in the month, kept with the payout to explain it later. */
async function lineSnapshot(
  db: Prisma.TransactionClient,
  agentId: string,
  value: IsoMonth,
): Promise<{
  owedCents: number;
  lines: {
    id: string;
    kind: string;
    orderId: string | null;
    productId: string | null;
    quantity: number | null;
    rateCents: number | null;
    basisPoints: number | null;
    amountCents: number;
  }[];
}> {
  const rows = await db.commissionLine.findMany({
    where: { layer: 'agent', agentId, month: at(value) },
    orderBy: { id: 'asc' },
  });
  return {
    owedCents: rows.reduce((sum, row) => sum + cents(row.amountCents), 0),
    lines: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      orderId: row.orderId,
      productId: row.productId,
      quantity: row.quantity,
      rateCents: row.rateCents === null ? null : cents(row.rateCents),
      basisPoints: row.basisPoints,
      amountCents: cents(row.amountCents),
    })),
  };
}

function viewPayout(row: PayoutRow, createdBy: string): Payout {
  return {
    id: row.id,
    version: row.version,
    owedCents: cents(row.owedCents),
    paidCents: cents(row.paidCents),
    paidOn: toIsoDate(row.paidOn),
    method: row.method,
    reference: row.reference,
    note: row.note,
    createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

const busy = (): ApiError =>
  new ApiError('version_conflict', 'Orders of the month are being updated. Try again.');

/**
 * Takes the row lock of a month in the given state, so close, reopen and payouts of one month run
 * one after the other. Null if the month is not in that state.
 */
async function lockPeriod(
  tx: Prisma.TransactionClient,
  value: IsoMonth,
  status: 'open' | 'closed',
): Promise<{ id: string } | null> {
  const period = await tx.commissionPeriod.findUnique({
    where: { month: at(value) },
    select: { id: true, version: true, status: true },
  });
  if (period?.status !== status) return null;
  const { count } = await tx.commissionPeriod.updateMany({
    where: { id: period.id, version: period.version, status },
    data: { version: { increment: 1 } },
  });
  if (count === 0) throw new ApiError('version_conflict');
  return { id: period.id };
}
