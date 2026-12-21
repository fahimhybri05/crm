import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import {
  earnedForOrder,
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
import { loadRates, unearnedWhere } from './poster.js';

type AgentPay = (typeof api)['agentPay'];
type Response<K extends keyof AgentPay> = ResponseOf<AgentPay[K]>;
type Request<K extends keyof AgentPay> = RequestOf<AgentPay[K]>;
type Entry = Response<'recordPayment'>;
type Balances = Omit<Response<'statement'>['months'][number], 'month'>;

const MAX_MONTHS = 36;
const DEFAULT_SCOPE = 'default';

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

  async rates({ query }: Request<'rates'>): Promise<Response<'rates'>> {
    if (query.agentId) await this.findAgent(this.prisma, query.agentId);
    const today = this.today();
    const [products, rates] = await Promise.all([
      this.prisma.product.findMany({
        where: { deletedAt: null },
        orderBy: [{ active: 'desc' }, { code: 'asc' }],
        select: { id: true, code: true, name: true, active: true },
      }),
      this.prisma.agentRate.findMany({
        where: {
          deletedAt: null,
          scopeKey: { in: query.agentId ? [query.agentId, DEFAULT_SCOPE] : [DEFAULT_SCOPE] },
        },
        orderBy: { effectiveFrom: 'desc' },
      }),
    ]);
    const inForce = (scope: string, productId: string) =>
      rates.find(
        (r) =>
          r.scopeKey === scope && r.productId === productId && toIsoDate(r.effectiveFrom) <= today,
      );
    const scope = query.agentId ?? DEFAULT_SCOPE;
    return {
      items: products.map((product) => {
        const own = inForce(scope, product.id);
        const current = own ?? (query.agentId ? inForce(DEFAULT_SCOPE, product.id) : undefined);
        return {
          product,
          currentCents: current ? cents(current.amountCents) : null,
          ownRate: own !== undefined,
          history: rates
            .filter((r) => r.scopeKey === scope && r.productId === product.id)
            .map((r) => ({
              id: r.id,
              amountCents: cents(r.amountCents),
              effectiveFrom: toIsoDate(r.effectiveFrom),
              reason: r.reason,
              createdAt: r.createdAt.toISOString(),
            })),
        };
      }),
    };
  }

  async setRate({ body }: Request<'setRate'>, actor: Actor): Promise<Response<'setRate'>> {
    return this.prisma.$transaction(async (tx) => {
      if (body.agentId) {
        const agent = await tx.agent.findFirst({ where: { id: body.agentId, deletedAt: null } });
        if (!agent) throw new ApiError('invalid_reference', 'The agent does not exist.');
      }
      const product = await tx.product.findFirst({
        where: { id: body.productId, deletedAt: null },
      });
      if (!product) throw new ApiError('invalid_reference', 'The product does not exist.');
      const scopeKey = body.agentId ?? DEFAULT_SCOPE;
      const effectiveFrom = toDate(body.effectiveFrom);
      const key = { scopeKey, productId: body.productId, effectiveFrom };
      const earlier = await tx.agentRate.findUnique({
        where: { scopeKey_productId_effectiveFrom: key },
      });
      const amountCents = BigInt(body.amountCents);
      const rate = earlier
        ? await tx.agentRate.update({
            where: { id: earlier.id },
            data: {
              amountCents,
              reason: body.reason ?? null,
              deletedAt: null,
              version: { increment: 1 },
            },
          })
        : await tx.agentRate.create({
            data: {
              ...key,
              agentId: body.agentId,
              amountCents,
              reason: body.reason ?? null,
              createdById: actor.userId,
            },
          });
      await audit(tx, actor, 'agent_rate.set', 'agent_rate', rate.id, {
        agentId: body.agentId,
        productCode: product.code,
        effectiveFrom: body.effectiveFrom,
        amountCents: {
          from: earlier ? cents(earlier.amountCents) : null,
          to: body.amountCents,
        } as unknown as Prisma.InputJsonValue,
      });
      return {
        id: rate.id,
        amountCents: cents(rate.amountCents),
        effectiveFrom: toIsoDate(rate.effectiveFrom),
        reason: rate.reason,
        createdAt: rate.createdAt.toISOString(),
      };
    });
  }

  async summary({ query }: Request<'summary'>): Promise<Response<'summary'>> {
    const period = toDate(monthStart(query.month));
    const [agents, before, during, waitingOrders] = await Promise.all([
      this.prisma.agent.findMany({
        where: { deletedAt: null },
        orderBy: { code: 'asc' },
        select: agentSelect,
      }),
      this.prisma.agentLedgerEntry.groupBy({
        by: ['agentId'],
        where: { period: { lt: period } },
        _sum: { amountCents: true },
      }),
      this.prisma.agentLedgerEntry.groupBy({
        by: ['agentId', 'kind'],
        where: { period },
        _sum: { amountCents: true },
        _count: { _all: true },
      }),
      this.prisma.order.count({ where: unearnedWhere }),
    ]);
    const items = agents.flatMap((agent) => {
      const opening = sumOf(
        before.find((row) => row.agentId === agent.id)?._sum ?? {
          amountCents: 0n,
        },
      );
      const rows = during.filter((row) => row.agentId === agent.id);
      if (!agent.active && opening === 0n && rows.length === 0) return [];
      const totals: PeriodTotal[] = rows.map((row) => ({
        period: monthStart(query.month),
        kind: row.kind,
        amountCents: sumOf(row._sum),
      }));
      const [month] = monthlyStatement(opening, [query.month], totals);
      if (!month) return [];
      const earnedOrders = rows.find((row) => row.kind === 'earned')?._count._all ?? 0;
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
      waitingOrders,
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
    const [before, during] = await Promise.all([
      this.prisma.agentLedgerEntry.aggregate({
        where: { agentId: agent.id, period: { lt: from } },
        _sum: { amountCents: true },
      }),
      this.prisma.agentLedgerEntry.groupBy({
        by: ['period', 'kind'],
        where: { agentId: agent.id, period: { gte: from, lte: to } },
        _sum: { amountCents: true },
      }),
    ]);
    const totals = during.map((row) => ({
      period: toIsoDate(row.period),
      kind: row.kind,
      amountCents: sumOf(row._sum),
    }));
    return {
      agent,
      months: monthlyStatement(sumOf(before._sum), months, totals).map(({ month, ...row }) => ({
        month,
        ...toBalances(row),
      })),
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

  async waiting({ query }: Request<'waiting'>): Promise<Response<'waiting'>> {
    const rows = await this.prisma.order.findMany({
      where: {
        ...unearnedWhere,
        ...(query.agentId && { agentId: query.agentId }),
        ...afterId(query.cursor),
      },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
      select: {
        id: true,
        orderNumber: true,
        installDate: true,
        agentId: true,
        agent: { select: agentSelect },
        customer: { select: { firstName: true, lastName: true, legalName: true } },
        lines: {
          where: { deletedAt: null },
          select: {
            productId: true,
            quantity: true,
            product: { select: { id: true, code: true, name: true } },
          },
        },
      },
    });
    const rates = await loadRates(this.prisma);
    return toPage(rows, query.limit, (order) => {
      const installDate = toIsoDate(order.installDate ?? new Date(0));
      const result = earnedForOrder(rates, order.agentId, installDate, order.lines);
      const missing = result.ok ? [] : result.missingProductIds;
      return {
        id: order.id,
        orderNumber: order.orderNumber,
        customerName: customerName(order.customer),
        installDate,
        agent: order.agent,
        missingProducts: order.lines
          .map((line) => line.product)
          .filter(
            (product, index, all) => missing.includes(product.id) && all.indexOf(product) === index,
          ),
      };
    });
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
