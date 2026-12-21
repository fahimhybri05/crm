import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import type { CommissionLineKind, Prisma, PrismaClient } from '@crm/db';
import {
  addMonths,
  monthlyStatement,
  monthsBetween,
  monthStart,
  type EarnedLine,
  type IsoMonth,
  type LedgerKind,
  type PeriodTotal,
} from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import { stringify } from 'csv-stringify/sync';
import type { Actor } from '../common/actor.js';
import { ApiError, invalid, isUniqueViolation } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { safeCell } from '../common/csv.js';
import { businessToday, customerName, toDate, toIsoDate } from '../common/format.js';
import { afterId, toPage } from '../common/paging.js';
import { PolicyService } from '../common/policy.service.js';
import { payAgents } from '../common/scope.js';
import { CONFIG, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';

type AgentPay = (typeof api)['agentPay'];
type Response<K extends keyof AgentPay> = ResponseOf<AgentPay[K]>;
type Request<K extends keyof AgentPay> = RequestOf<AgentPay[K]>;
type Entry = Response<'recordPayment'>;
type Balances = Omit<Response<'statement'>['months'][number], 'month' | 'payout'>;

const MAX_MONTHS = 36;

const agentSelect = { id: true, code: true, displayName: true, active: true } as const;
const entryInclude = {
  order: {
    select: {
      id: true,
      orderNumber: true,
      customer: { select: { firstName: true, lastName: true, legalName: true } },
    },
  },
} satisfies Prisma.AgentLedgerEntryInclude;
type EntryRow = Prisma.AgentLedgerEntryGetPayload<{ include: typeof entryInclude }>;

const toMonth = (period: Date): IsoMonth => toIsoDate(period).slice(0, 7);
const cents = (value: bigint): number => Number(value);
const dollars = (value: number): string => (value / 100).toFixed(2);

function toBalances(row: Omit<ReturnType<typeof monthlyStatement>[number], 'month'>): Balances {
  return {
    openingCents: cents(row.openingCents),
    earnedCents: cents(row.earnedCents),
    clawbackCents: cents(row.clawbackCents),
    adjustmentCents: cents(row.adjustmentCents),
    paidCents: cents(row.paidCents),
    closingCents: cents(row.closingCents),
  };
}

const sumOf = (sum: { amountCents: bigint | null }): bigint => sum.amountCents ?? 0n;

/** A void cancels an earning in its own month, so it counts against "earned". */
const LINE_KIND_IN_LEDGER: Readonly<Record<CommissionLineKind, LedgerKind>> = {
  earn: 'earned',
  void: 'earned',
  clawback: 'clawback',
  adjustment: 'adjustment',
};

const activeAgentEarn = {
  layer: 'agent',
  kind: 'earn',
  reversedBy: { is: null },
} satisfies Prisma.CommissionLineWhereInput;

@Injectable()
export class AgentPayService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PolicyService) private readonly policies: PolicyService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  private today(): string {
    return businessToday(this.config.businessTimeZone);
  }

  private async findAgent(
    db: Prisma.TransactionClient,
    id: string,
    scope: Prisma.AgentWhereInput = {},
  ) {
    const agent = await db.agent.findFirst({
      where: { AND: [scope, { id, deletedAt: null }] },
      select: agentSelect,
    });
    if (!agent) throw new ApiError('not_found');
    return agent;
  }

  async summary({ query }: Request<'summary'>): Promise<Response<'summary'>> {
    const period = toDate(monthStart(query.month));
    const [agents, before, during, earning, rateMissingLines] = await Promise.all([
      this.prisma.agent.findMany({
        where: { deletedAt: null },
        orderBy: { code: 'asc' },
        select: agentSelect,
      }),
      this.balancesBefore(period),
      this.totalsIn({ gte: period, lte: period }),
      this.prisma.commissionLine.groupBy({
        by: ['agentId', 'orderId'],
        where: { ...activeAgentEarn, month: period },
      }),
      this.prisma.commissionLine.count({
        where: { ...activeAgentEarn, month: period, rateMissing: true },
      }),
    ]);
    const items = agents.flatMap((agent) => {
      const opening = before.get(agent.id) ?? 0n;
      const totals = during.filter((row) => row.agentId === agent.id);
      if (!agent.active && opening === 0n && totals.length === 0) return [];
      const [month] = monthlyStatement(opening, [query.month], totals);
      if (!month) return [];
      const earnedOrders = earning.filter((row) => row.agentId === agent.id).length;
      return [{ agent, earnedOrders, ...toBalances(month) }];
    });
    const total = (field: keyof Balances): number =>
      items.reduce((sum, item) => sum + item[field], 0);
    return {
      month: query.month,
      items,
      totals: {
        openingCents: total('openingCents'),
        earnedCents: total('earnedCents'),
        clawbackCents: total('clawbackCents'),
        adjustmentCents: total('adjustmentCents'),
        paidCents: total('paidCents'),
        closingCents: total('closingCents'),
      },
      rateMissingLines,
    };
  }

  async statement(
    { params, query }: Request<'statement'>,
    actor: Actor,
  ): Promise<Response<'statement'>> {
    const months = monthsBetween(query.from, query.to);
    if (months.length > MAX_MONTHS) {
      throw invalid('from', `Ask for at most ${MAX_MONTHS} months`);
    }
    const agent = await this.findAgent(this.prisma, params.id, payAgents(actor));
    const from = toDate(monthStart(query.from));
    const to = toDate(monthStart(query.to));
    const [before, totals, payouts] = await Promise.all([
      this.balancesBefore(from, agent.id),
      this.totalsIn({ gte: from, lte: to }, agent.id),
      this.prisma.agentPayout.findMany({
        where: { agentId: agent.id, deletedAt: null, month: { gte: from, lte: to } },
        select: { month: true, paidCents: true, paidOn: true },
      }),
    ]);
    return {
      agent,
      months: monthlyStatement(before.get(agent.id) ?? 0n, months, totals).map(
        ({ month, ...row }) => {
          const payout = payouts.find((item) => toMonth(item.month) === month);
          return {
            month,
            ...toBalances(row),
            payout: payout
              ? { paidCents: cents(payout.paidCents), paidOn: toIsoDate(payout.paidOn) }
              : null,
          };
        },
      ),
    };
  }

  async entries({ params, query }: Request<'entries'>, actor: Actor): Promise<Response<'entries'>> {
    await this.findAgent(this.prisma, params.id, payAgents(actor));
    const rows = await this.prisma.agentLedgerEntry.findMany({
      where: {
        agentId: params.id,
        ...(query.month && { period: toDate(monthStart(query.month)) }),
        ...afterId(query.cursor),
      },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
      include: entryInclude,
    });
    const view = await this.viewer(this.prisma, rows);
    return toPage(rows, query.limit, view);
  }

  recordPayment(
    { params, body }: Request<'recordPayment'>,
    actor: Actor,
    key: string,
  ): Promise<Entry> {
    if (body.paidOn > this.today()) throw invalid('paidOn', 'Cannot be in the future');
    return this.addEntry(actor, `agent-payment:${actor.userId}:${key}`, async (tx) => {
      await this.findAgent(tx, params.id);
      return {
        agentId: params.id,
        kind: 'payment',
        amountCents: -BigInt(body.amountCents),
        period: toDate(monthStart(body.paidOn)),
        occurredOn: toDate(body.paidOn),
        method: body.method ?? null,
        reference: body.reference ?? null,
        reason: body.note ?? null,
      };
    });
  }

  addAdjustment(
    { params, body }: Request<'addAdjustment'>,
    actor: Actor,
    key: string,
  ): Promise<Entry> {
    const today = this.today();
    return this.addEntry(actor, `agent-adjustment:${actor.userId}:${key}`, async (tx) => {
      await this.findAgent(tx, params.id);
      if (body.orderId) {
        const order = await tx.order.findFirst({
          where: { id: body.orderId, agentId: params.id },
          select: { id: true },
        });
        if (!order) throw new ApiError('invalid_reference', "The order is not this agent's.");
      }
      return {
        agentId: params.id,
        kind: 'adjustment',
        amountCents: BigInt(body.amountCents),
        period: toDate(monthStart(body.month ?? today)),
        occurredOn: toDate(today),
        orderId: body.orderId ?? null,
        reason: body.reason,
      };
    });
  }

  async exportCsv({ query }: Request<'export'>, actor: Actor): Promise<string> {
    const { items, totals } = await this.summary({ query, params: undefined, body: undefined });
    const header = [
      'Agent code',
      'Agent',
      'Month',
      'Orders earned',
      'Opening balance',
      'Earned',
      'Clawbacks',
      'Adjustments',
      'Paid',
      'Payable',
    ];
    const money = (b: Balances) => [
      dollars(b.openingCents),
      dollars(b.earnedCents),
      dollars(b.clawbackCents),
      dollars(b.adjustmentCents),
      dollars(b.paidCents),
      dollars(b.closingCents),
    ];
    const rows = [
      ...items.map((item) => [
        safeCell(item.agent.code),
        safeCell(item.agent.displayName),
        query.month,
        String(item.earnedOrders),
        ...money(item),
      ]),
      [
        '',
        'Total',
        query.month,
        String(items.reduce((n, i) => n + i.earnedOrders, 0)),
        ...money(totals),
      ],
    ];
    await audit(this.prisma, actor, 'agent_pay.exported', 'report', 'agent-pay.csv', {
      month: query.month,
      rows: items.length,
    });
    return stringify([header, ...rows], { bom: true });
  }

  /** Adds one ledger row with its audit entry; a repeated key returns the first row. */
  private async addEntry(
    actor: Actor,
    idempotencyKey: string,
    build: (
      tx: Prisma.TransactionClient,
    ) => Promise<
      Omit<Prisma.AgentLedgerEntryUncheckedCreateInput, 'policyVersion' | 'createdById'>
    >,
  ): Promise<Entry> {
    const earlier = async (): Promise<EntryRow | null> =>
      this.prisma.agentLedgerEntry.findUnique({ where: { idempotencyKey }, include: entryInclude });
    const replay = async (row: EntryRow, data: { agentId: string; amountCents: unknown }) => {
      if (row.agentId !== data.agentId || row.amountCents !== data.amountCents) {
        throw new ApiError('idempotency_key_reused');
      }
      return (await this.viewer(this.prisma, [row]))(row);
    };
    const found = await earlier();
    let data: { agentId: string; amountCents: unknown } | undefined;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const built = await build(tx);
        data = built;
        if (found) return replay(found, built);
        const { policy } = await this.policies.current(tx);
        const row = await tx.agentLedgerEntry.create({
          data: {
            ...built,
            policyVersion: policy.version,
            idempotencyKey,
            createdById: actor.userId,
          },
          include: entryInclude,
        });
        await audit(tx, actor, `agent_pay.${row.kind}`, 'agent', row.agentId, {
          entryId: row.id,
          amountCents: cents(row.amountCents),
          month: toMonth(row.period),
          ...(row.reason && { reason: row.reason }),
        });
        return (await this.viewer(tx, [row]))(row);
      });
    } catch (error) {
      if (!isUniqueViolation(error) || !data) throw error;
      const raced = await earlier();
      if (!raced) throw error;
      return replay(raced, data);
    }
  }

  /**
   * Balance per agent before a month. Earnings come from agent commission lines (ADR 0008);
   * payments, adjustments and rows posted before the engine come from the ledger.
   */
  private async balancesBefore(period: Date, agentId?: string): Promise<Map<string, bigint>> {
    const [ledger, lines, payouts] = await Promise.all([
      this.prisma.agentLedgerEntry.groupBy({
        by: ['agentId'],
        where: { period: { lt: period }, ...(agentId && { agentId }) },
        _sum: { amountCents: true },
      }),
      this.prisma.commissionLine.groupBy({
        by: ['agentId'],
        where: { layer: 'agent', month: { lt: period }, ...(agentId && { agentId }) },
        _sum: { amountCents: true },
      }),
      this.prisma.agentPayout.groupBy({
        by: ['agentId'],
        where: { deletedAt: null, paidOn: { lt: period }, ...(agentId && { agentId }) },
        _sum: { paidCents: true },
      }),
    ]);
    const balances = new Map<string, bigint>();
    const add = (id: string, amount: bigint) => balances.set(id, (balances.get(id) ?? 0n) + amount);
    for (const row of [...ledger, ...lines]) add(row.agentId, sumOf(row._sum));
    for (const row of payouts) add(row.agentId, -(row._sum.paidCents ?? 0n));
    return balances;
  }

  /**
   * Totals per agent, month and ledger kind, from the ledger, the agent commission lines and the
   * month payouts. A payout counts as a payment in the month it was paid.
   */
  private async totalsIn(
    range: { gte: Date; lte: Date },
    agentId?: string,
  ): Promise<(PeriodTotal & { agentId: string })[]> {
    const [ledger, lines, payouts] = await Promise.all([
      this.prisma.agentLedgerEntry.groupBy({
        by: ['agentId', 'period', 'kind'],
        where: { period: range, ...(agentId && { agentId }) },
        _sum: { amountCents: true },
      }),
      this.prisma.commissionLine.groupBy({
        by: ['agentId', 'month', 'kind'],
        where: { layer: 'agent', month: range, ...(agentId && { agentId }) },
        _sum: { amountCents: true },
      }),
      this.prisma.agentPayout.findMany({
        where: {
          deletedAt: null,
          paidOn: { gte: range.gte, lt: toDate(monthStart(addMonths(toMonth(range.lte), 1))) },
          ...(agentId && { agentId }),
        },
        select: { agentId: true, paidOn: true, paidCents: true },
      }),
    ]);
    return [
      ...payouts.map((row) => ({
        agentId: row.agentId,
        period: monthStart(toIsoDate(row.paidOn)),
        kind: 'payment' as const,
        amountCents: -row.paidCents,
      })),
      ...ledger.map((row) => ({
        agentId: row.agentId,
        period: toIsoDate(row.period),
        kind: row.kind,
        amountCents: sumOf(row._sum),
      })),
      ...lines.map((row) => ({
        agentId: row.agentId,
        period: toIsoDate(row.month),
        kind: LINE_KIND_IN_LEDGER[row.kind],
        amountCents: sumOf(row._sum),
      })),
    ];
  }

  /** Loads the names an entry shows, then returns a function that turns a row into its view. */
  private async viewer(
    db: Prisma.TransactionClient,
    rows: readonly EntryRow[],
  ): Promise<(row: EntryRow) => Entry> {
    const productIds = new Set<string>();
    for (const row of rows) {
      for (const line of (row.detail ?? []) as unknown as EarnedLine[])
        productIds.add(line.productId);
    }
    const [users, products] = await Promise.all([
      db.user.findMany({
        where: { id: { in: [...new Set(rows.map((row) => row.createdById))] } },
        select: { id: true, displayName: true },
      }),
      db.product.findMany({
        where: { id: { in: [...productIds] } },
        select: { id: true, code: true },
      }),
    ]);
    const userName = new Map(users.map((u) => [u.id, u.displayName]));
    const productCode = new Map(products.map((p) => [p.id, p.code]));
    return (row) => ({
      id: row.id,
      kind: row.kind as LedgerKind,
      amountCents: cents(row.amountCents),
      month: toMonth(row.period),
      occurredOn: toIsoDate(row.occurredOn),
      order: row.order
        ? {
            id: row.order.id,
            orderNumber: row.order.orderNumber,
            customerName: customerName(row.order.customer),
          }
        : null,
      method: row.method,
      reference: row.reference,
      reason: row.reason,
      detail: row.detail
        ? (row.detail as unknown as EarnedLine[]).map((line) => ({
            productCode: productCode.get(line.productId) ?? '',
            quantity: line.quantity,
            rateCents: Number(line.rateCents),
            amountCents: Number(line.amountCents),
          }))
        : null,
      createdBy: userName.get(row.createdById) ?? '',
      createdAt: row.createdAt.toISOString(),
    });
  }
}
