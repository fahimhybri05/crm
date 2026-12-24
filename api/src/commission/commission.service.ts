import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import {
  addMonths,
  checkProductRule,
  monthsBetween,
  monthStart,
  nextTierAt,
  type IsoMonth,
  type ProductRule,
  type ProductRuleProblem,
} from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import { sha256 } from '../auth/crypto.js';
import { can, type Actor } from '../common/actor.js';
import { ApiError, invalid, isUniqueViolation } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { customerName, toDate, toIsoDate } from '../common/format.js';
import { afterId, toPage } from '../common/paging.js';
import { payAgents } from '../common/scope.js';
import { PRISMA } from '../common/tokens.js';
import {
  CommissionEngine,
  flagMonth,
  installCount,
  monthOrderIds,
  type OrderPlan,
} from './engine.js';

type Api = (typeof api)['commission'];
type Req<K extends keyof Api> = RequestOf<Api[K]>;
type Res<K extends keyof Api> = ResponseOf<Api[K]>;

const RECALCULATE_TIMEOUT_MS = 120_000;
const MAX_REPORT_MONTHS = 36;
const cents = (value: bigint | null | undefined): number => Number(value ?? 0n);
const toMonth = (date: Date): IsoMonth => toIsoDate(date).slice(0, 7);
const monthRange = (value: IsoMonth) => ({
  gte: toDate(monthStart(value)),
  lt: toDate(monthStart(addMonths(value, 1))),
});

const RULE_PROBLEMS: Readonly<Record<ProductRuleProblem, string>> = {
  missing_reference: 'Pick the product to take the rate from',
  self_reference: 'A product cannot take its rate from itself',
  reference_chain:
    'The other product must use its own rate, and no product may take its rate from this one',
  manual_reference: 'The other product has amounts typed per order line, not a rate to copy',
};

const lineInclude = {
  order: {
    select: {
      id: true,
      orderNumber: true,
      customer: { select: { firstName: true, lastName: true, legalName: true } },
    },
  },
  agent: { select: { id: true, displayName: true } },
  source: { select: { id: true, name: true } },
  product: { select: { id: true, name: true } },
  rateProduct: { select: { id: true, name: true } },
  reversedBy: { select: { id: true } },
} satisfies Prisma.CommissionLineInclude;
type LineRow = Prisma.CommissionLineGetPayload<{ include: typeof lineInclude }>;

@Injectable()
export class CommissionService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CommissionEngine) private readonly engine: CommissionEngine,
  ) {}

  async rateCard({ query }: Req<'rateCard'>, actor: Actor): Promise<Res<'rateCard'>> {
    if (query.card.startsWith('tier:') && !can(actor, 'commission.view_dealer')) {
      throw new ApiError('forbidden', 'Dealer tier rates need "commission.view_dealer".');
    }
    const rows = await this.prisma.rateCardEntry.findMany({
      where: { cardKey: query.card },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    const names = await this.userNames(rows.map((row) => row.createdById));
    return {
      items: rows.map((row) => ({
        id: row.id,
        productId: row.productId,
        sourceId: row.sourceId,
        amountCents: row.amountCents === null ? null : cents(row.amountCents),
        effectiveFrom: toIsoDate(row.effectiveFrom),
        reason: row.reason,
        createdBy: names.get(row.createdById) ?? 'System',
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async setRates({ body }: Req<'setRates'>, actor: Actor): Promise<Res<'setRates'>> {
    const { card } = body;
    if (card.kind === 'dealer_tier' && !can(actor, 'commission.view_dealer')) {
      throw new ApiError('forbidden', 'Dealer tier rates need "commission.view_dealer".');
    }
    const keys = body.rates.map((rate) => `${rate.productId}|${rate.sourceId ?? 'any'}`);
    if (new Set(keys).size !== keys.length) {
      throw invalid('rates', 'Each product and source may appear once');
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        await requireReferences(tx, {
          agentIds: card.kind === 'agent' ? [card.agentId] : [],
          productIds: body.rates.map((rate) => rate.productId),
          sourceIds: body.rates.flatMap((rate) => (rate.sourceId ? [rate.sourceId] : [])),
        });
        const cardKey = card.kind === 'agent' ? `agent:${card.agentId}` : `tier:${card.tier}`;
        for (const rate of body.rates) {
          await tx.rateCardEntry.create({
            data: {
              kind: card.kind,
              agentId: card.kind === 'agent' ? card.agentId : null,
              tier: card.kind === 'dealer_tier' ? card.tier : null,
              cardKey,
              productId: rate.productId,
              sourceId: rate.sourceId,
              sourceKey: rate.sourceId ?? 'any',
              amountCents: rate.amountCents === null ? null : BigInt(rate.amountCents),
              effectiveFrom: toDate(body.effectiveFrom),
              reason: body.reason,
              createdById: actor.userId,
            },
          });
        }
        await audit(tx, actor, 'commission.rates_set', 'rate_card', cardKey, {
          effectiveFrom: body.effectiveFrom,
          reason: body.reason,
          rates: body.rates.map((rate) => ({ ...rate })),
        });
        return { created: body.rates.length };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ApiError(
          'already_exists',
          'A rate for one of these products and sources already starts on this date.',
        );
      }
      throw error;
    }
  }

  async multipliers({ query }: Req<'multipliers'>): Promise<Res<'multipliers'>> {
    const rows = await this.prisma.agentMultiplier.findMany({
      where: { month: toDate(monthStart(query.month)), deletedAt: null },
      orderBy: [{ agentId: 'asc' }, { createdAt: 'asc' }],
      include: multiplierInclude,
    });
    return { items: rows.map(viewMultiplier) };
  }

  async createMultiplier(
    { body }: Req<'createMultiplier'>,
    actor: Actor,
  ): Promise<Res<'createMultiplier'>> {
    const duplicate = () =>
      new ApiError(
        'already_exists',
        'This agent already has a multiplier for this month and source.',
      );
    try {
      return await this.createMultiplierOnce(body, actor, duplicate);
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicate();
      throw error;
    }
  }

  private createMultiplierOnce(
    body: Req<'createMultiplier'>['body'],
    actor: Actor,
    duplicate: () => ApiError,
  ): Promise<Res<'createMultiplier'>> {
    return this.prisma.$transaction(async (tx) => {
      await requireOpen(tx, body.month);
      await requireReferences(tx, {
        agentIds: [body.agentId],
        productIds: [],
        sourceIds: body.sourceId ? [body.sourceId] : [],
      });
      const month = toDate(monthStart(body.month));
      const taken = await tx.agentMultiplier.count({
        where: { agentId: body.agentId, month, sourceId: body.sourceId, deletedAt: null },
      });
      if (taken > 0) throw duplicate();
      const row = await tx.agentMultiplier.create({
        data: {
          agentId: body.agentId,
          month,
          sourceId: body.sourceId,
          basisPoints: body.basisPoints,
          note: body.note ?? null,
          liveKey: multiplierKey(body.agentId, body.month, body.sourceId),
          createdById: actor.userId,
        },
        include: multiplierInclude,
      });
      await flagMonth(tx, body.month, actor);
      await audit(tx, actor, 'commission.multiplier_created', 'agent_multiplier', row.id, {
        agentId: body.agentId,
        month: body.month,
        sourceId: body.sourceId,
        basisPoints: body.basisPoints,
      });
      return viewMultiplier(row);
    });
  }

  updateMultiplier(
    { params, body }: Req<'updateMultiplier'>,
    version: number,
    actor: Actor,
  ): Promise<Res<'updateMultiplier'>> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.agentMultiplier.findFirst({
        where: { id: params.id, deletedAt: null },
      });
      if (!current) throw new ApiError('not_found');
      const month = toMonth(current.month);
      await requireOpen(tx, month);
      const { count } = await tx.agentMultiplier.updateMany({
        where: { id: current.id, version, deletedAt: null },
        data: {
          basisPoints: body.basisPoints,
          note: body.note,
          ...(body.removed && { deletedAt: new Date(), liveKey: null }),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw new ApiError('version_conflict');
      await flagMonth(tx, month, actor);
      await audit(tx, actor, 'commission.multiplier_updated', 'agent_multiplier', current.id, {
        before: { basisPoints: current.basisPoints, note: current.note },
        after: { ...body },
      });
      return viewMultiplier(
        await tx.agentMultiplier.findUniqueOrThrow({
          where: { id: current.id },
          include: multiplierInclude,
        }),
      );
    });
  }

  async settings(): Promise<Res<'settings'>> {
    const [products, agents] = await Promise.all([
      this.prisma.product.findMany({
        where: { deletedAt: null },
        orderBy: { name: 'asc' },
        select: {
          id: true,
          version: true,
          name: true,
          active: true,
          commissionMode: true,
          commissionRefProductId: true,
          flatAmountCents: true,
        },
      }),
      this.prisma.agent.findMany({
        where: { deletedAt: null },
        orderBy: { code: 'asc' },
        select: { id: true, version: true, displayName: true, active: true, earnsPayout: true },
      }),
    ]);
    return {
      products: products.map((product) => ({
        id: product.id,
        version: product.version,
        name: product.name,
        active: product.active,
        mode: product.commissionMode,
        refProductId: product.commissionRefProductId,
        flatAmountCents: product.flatAmountCents === null ? null : cents(product.flatAmountCents),
      })),
      agents: agents.map((agent) => ({
        id: agent.id,
        version: agent.version,
        name: agent.displayName,
        active: agent.active,
        earnsPayout: agent.earnsPayout,
      })),
    };
  }

  setProductMode(
    { params, body }: Req<'setProductMode'>,
    version: number,
    actor: Actor,
  ): Promise<Res<'setProductMode'>> {
    return this.prisma.$transaction(async (tx) => {
      const products = await tx.product.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          commissionMode: true,
          commissionRefProductId: true,
          flatAmountCents: true,
        },
      });
      const current = products.find((product) => product.id === params.id);
      if (!current) throw new ApiError('not_found');
      const rule: ProductRule = {
        id: current.id,
        mode: body.mode,
        refProductId: body.mode === 'same_as_product' ? body.refProductId : null,
        flatAmountCents: body.flatAmountCents === null ? null : BigInt(body.flatAmountCents),
      };
      const rules = new Map<string, ProductRule>(
        products.map((product) => [
          product.id,
          {
            id: product.id,
            mode: product.commissionMode,
            refProductId: product.commissionRefProductId,
            flatAmountCents: product.flatAmountCents,
          },
        ]),
      );
      rules.set(rule.id, rule);
      const problem = checkProductRule(rule, rules);
      if (problem) throw invalid('refProductId', RULE_PROBLEMS[problem]);
      const { count } = await tx.product.updateMany({
        where: { id: current.id, version, deletedAt: null },
        data: {
          commissionMode: rule.mode,
          commissionRefProductId: rule.refProductId,
          flatAmountCents: rule.flatAmountCents,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw new ApiError('version_conflict');
      await audit(tx, actor, 'commission.product_mode_set', 'product', current.id, {
        before: {
          mode: current.commissionMode,
          refProductId: current.commissionRefProductId,
          flatAmountCents: current.flatAmountCents === null ? null : cents(current.flatAmountCents),
        },
        after: { ...body },
      });
      return { id: current.id, version: version + 1 };
    });
  }

  setAgentPayout(
    { params, body }: Req<'setAgentPayout'>,
    version: number,
    actor: Actor,
  ): Promise<Res<'setAgentPayout'>> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.agent.findFirst({
        where: { id: params.id, deletedAt: null },
        select: { id: true, earnsPayout: true },
      });
      if (!current) throw new ApiError('not_found');
      const { count } = await tx.agent.updateMany({
        where: { id: current.id, version, deletedAt: null },
        data: { earnsPayout: body.earnsPayout, version: { increment: 1 } },
      });
      if (count === 0) throw new ApiError('version_conflict');
      // The agent's lines of every open month follow the change on the next worker pass.
      const [months, closed] = await Promise.all([
        tx.commissionLine.groupBy({ by: ['month'], where: { agentId: current.id } }),
        tx.commissionPeriod.findMany({ where: { status: 'closed' }, select: { month: true } }),
      ]);
      const isClosed = new Set(closed.map((period) => toMonth(period.month)));
      for (const row of months) {
        if (!isClosed.has(toMonth(row.month))) await flagMonth(tx, toMonth(row.month), actor);
      }
      await audit(tx, actor, 'commission.agent_payout_set', 'agent', current.id, {
        before: current.earnsPayout,
        after: body.earnsPayout,
      });
      return { id: current.id, version: version + 1 };
    });
  }

  /** Dealer P&L: each month's figures, summed from the same commission lines as the month page. */
  async dealerReport({ query }: Req<'dealerReport'>): Promise<Res<'dealerReport'>> {
    const months = monthsBetween(query.from, query.to);
    if (months.length > MAX_REPORT_MONTHS) {
      throw invalid('from', `Ask for at most ${MAX_REPORT_MONTHS} months`);
    }
    const range = { gte: toDate(monthStart(query.from)), lte: toDate(monthStart(query.to)) };
    // One query per figure over the whole range, grouped by month, and one pricing context.
    const [context, periods, byLayer, clawbacks, missing, paid] = await Promise.all([
      this.engine.loadContext(this.prisma),
      this.prisma.commissionPeriod.findMany({
        where: { month: range },
        select: { month: true, status: true, finalTier: true },
      }),
      this.prisma.commissionLine.groupBy({
        by: ['month', 'layer'],
        where: { month: range },
        _sum: { amountCents: true },
      }),
      this.prisma.commissionLine.groupBy({
        by: ['month'],
        where: { month: range, kind: 'clawback' },
        _sum: { amountCents: true },
      }),
      this.prisma.commissionLine.groupBy({
        by: ['month'],
        where: { month: range, kind: 'earn', rateMissing: true, reversedBy: { is: null } },
        _count: { _all: true },
      }),
      this.prisma.agentPayout.groupBy({
        by: ['month'],
        where: { deletedAt: null, month: range },
        _sum: { paidCents: true },
      }),
    ]);
    const unit = context.policy.config.commission.tierCountUnit;
    const items = [];
    for (const value of months) {
      const of = <T extends { month: Date }>(rows: readonly T[]) =>
        rows.filter((row) => toMonth(row.month) === value);
      const period = of(periods)[0];
      const layer = (name: 'dealer' | 'agent') =>
        cents(of(byLayer).find((row) => row.layer === name)?._sum.amountCents);
      const dealerCents = layer('dealer');
      const agentCents = layer('agent');
      items.push({
        month: value,
        status: period?.status ?? 'open',
        tier: await this.engine.tierOf(this.prisma, context, value),
        tierIsFinal: period?.finalTier !== null && period?.finalTier !== undefined,
        installCount: await installCount(this.prisma, value, unit),
        rateMissingLines: of(missing)[0]?._count._all ?? 0,
        dealerCents,
        agentCents,
        keptCents: dealerCents - agentCents,
        clawbackCents: cents(of(clawbacks)[0]?._sum.amountCents),
        paidCents: cents(of(paid)[0]?._sum.paidCents),
      });
    }
    return { items };
  }

  async month({ params }: Req<'month'>): Promise<Res<'month'>> {
    const value = params.month;
    const at = toDate(monthStart(value));
    const context = await this.engine.loadContext(this.prisma);
    const [period, byLayer, clawbacks, missing, perAgent, missingPerAgent, ordersPerAgent, agents] =
      await Promise.all([
        this.prisma.commissionPeriod.findUnique({ where: { month: at } }),
        this.prisma.commissionLine.groupBy({
          by: ['layer'],
          where: { month: at },
          _sum: { amountCents: true },
        }),
        this.prisma.commissionLine.aggregate({
          where: { month: at, kind: 'clawback' },
          _sum: { amountCents: true },
        }),
        this.prisma.commissionLine.count({ where: activeMissing(at) }),
        this.prisma.commissionLine.groupBy({
          by: ['agentId', 'layer'],
          where: { month: at },
          _sum: { amountCents: true },
        }),
        this.prisma.commissionLine.groupBy({
          by: ['agentId'],
          where: activeMissing(at),
          _count: { _all: true },
        }),
        // Grouped on the line's agent, like the amounts, so a reassigned order counts once.
        this.prisma.commissionLine.groupBy({
          by: ['agentId', 'orderId'],
          where: { month: at, layer: 'dealer', kind: 'earn', reversedBy: { is: null } },
        }),
        this.prisma.agent.findMany({
          select: { id: true, displayName: true, earnsPayout: true, active: true, deletedAt: true },
          orderBy: { code: 'asc' },
        }),
      ]);
    const sum = (layer: 'dealer' | 'agent') =>
      cents(byLayer.find((row) => row.layer === layer)?._sum.amountCents);
    const dealerCents = sum('dealer');
    const agentCents = sum('agent');
    const agentRows = agents.flatMap((agent) => {
      const of = (layer: 'dealer' | 'agent') =>
        cents(
          perAgent.find((row) => row.agentId === agent.id && row.layer === layer)?._sum.amountCents,
        );
      const orders = ordersPerAgent.filter((row) => row.agentId === agent.id).length;
      const rateMissingLines =
        missingPerAgent.find((row) => row.agentId === agent.id)?._count._all ?? 0;
      const has = perAgent.some((row) => row.agentId === agent.id);
      if (!has && orders === 0) return [];
      return [
        {
          agent: { id: agent.id, name: agent.displayName },
          inactive: !agent.active || agent.deletedAt !== null,
          earnsPayout: agent.earnsPayout,
          orders,
          dealerCents: of('dealer'),
          agentCents: of('agent'),
          rateMissingLines,
        },
      ];
    });
    const tier = await this.engine.tierOf(this.prisma, context, value);
    const tierIsFinal = period?.finalTier !== null && period?.finalTier !== undefined;
    const { config } = await this.engine.policyOf(this.prisma, context, value);
    return {
      month: value,
      status: period?.status ?? 'open',
      tier,
      tierIsFinal,
      nextTierAt: tierIsFinal ? null : nextTierAt(tier, config.commission.tierMinimums),
      // Counted in the unit of the month's own rules, like its tier.
      installCount: await installCount(this.prisma, value, config.commission.tierCountUnit),
      rateMissingLines: missing,
      dealerCents,
      agentCents,
      keptCents: dealerCents - agentCents,
      clawbackCents: cents(clawbacks._sum.amountCents),
      agents: agentRows,
    };
  }

  async lines({ query }: Req<'lines'>, actor: Actor): Promise<Res<'lines'>> {
    const { cursor, limit, layer, month, agentId, orderId, rateMissing } = query;
    if (layer === 'dealer' && !can(actor, 'commission.view_dealer')) {
      throw new ApiError('forbidden', 'Dealer lines need "commission.view_dealer".');
    }
    const agentScope: Prisma.AgentWhereInput =
      layer === 'dealer'
        ? {}
        : {
            AND: [
              payAgents(actor),
              can(actor, 'payouts.view') ? {} : { id: actor.agentId ?? { in: [] } },
            ],
          };
    const rows = await this.prisma.commissionLine.findMany({
      where: {
        layer,
        agent: agentScope,
        ...(month && { month: monthRange(month) }),
        ...(agentId && { agentId }),
        ...(orderId && { orderId }),
        ...(rateMissing !== undefined && { rateMissing }),
        ...afterId(cursor),
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
      include: lineInclude,
    });
    return toPage(rows, limit, viewLine);
  }

  async recalculate(
    { params, body }: Req<'recalculate'>,
    actor: Actor,
  ): Promise<Res<'recalculate'>> {
    // The preview and the change both show and move dealer money.
    if (!can(actor, 'commission.view_dealer')) {
      throw new ApiError('forbidden', 'Recalculating a month needs "commission.view_dealer".');
    }
    const value = params.month;
    const preview = await this.plan(this.prisma, value);
    if (!body.confirm)
      return { ...(await this.describe(this.prisma, value, preview)), applied: false };
    return this.prisma.$transaction(
      async (tx) => {
        await requireOpen(tx, value);
        const fresh = await this.plan(tx, value);
        if (fresh.checksum !== body.confirm) {
          throw new ApiError(
            'version_conflict',
            'The month changed since the preview. Preview it again.',
          );
        }
        const context = await this.engine.loadContext(tx);
        for (const plan of fresh.plans) {
          if (plan.create.length === 0 && plan.reverse.length === 0) continue;
          const written = await this.engine.syncOrder(tx, plan.orderId, context, {
            reprice: value,
            includeHistory: true,
          });
          // Under READ COMMITTED a worker may commit between the check and the write: write only
          // exactly what was previewed, or nothing.
          if (!written || fingerprintOf(written) !== fingerprintOf(plan)) {
            throw new ApiError('version_conflict', 'The month is being updated. Try again.');
          }
        }
        const result = await this.describe(tx, value, fresh);
        await audit(tx, actor, 'commission.month_recalculated', 'commission_month', value, {
          changes: result.changes.length,
          before: result.beforeCents,
          after: result.afterCents,
        });
        return { ...result, applied: true };
      },
      { timeout: RECALCULATE_TIMEOUT_MS },
    );
  }

  private async plan(db: Prisma.TransactionClient, value: IsoMonth) {
    await requireOpen(db, value);
    const context = await this.engine.loadContext(db);
    const plans: OrderPlan[] = [];
    for (const id of await monthOrderIds(db, value)) {
      const plan = await this.engine.syncOrder(db, id, context, {
        reprice: value,
        includeHistory: true,
        dryRun: true,
      });
      if (plan) plans.push(plan);
    }
    const fingerprint = plans
      .filter((plan) => plan.create.length > 0 || plan.reverse.length > 0)
      .map(fingerprintOf);
    return { plans, checksum: sha256(JSON.stringify(fingerprint)) };
  }

  private async describe(
    db: Prisma.TransactionClient,
    value: IsoMonth,
    { plans, checksum }: { plans: OrderPlan[]; checksum: string },
  ): Promise<Omit<Res<'recalculate'>, 'applied'>> {
    const changed = plans.filter((plan) => plan.create.length > 0 || plan.reverse.length > 0);
    const [orders, products, agents] = await Promise.all([
      db.order.findMany({
        where: { id: { in: changed.map((plan) => plan.orderId) } },
        select: {
          id: true,
          orderNumber: true,
          customer: { select: { firstName: true, lastName: true, legalName: true } },
        },
      }),
      db.product.findMany({ select: { id: true, name: true } }),
      db.agent.findMany({ select: { id: true, displayName: true } }),
    ]);
    const productName = new Map(products.map((product) => [product.id, product.name]));
    const agentName = new Map(agents.map((agent) => [agent.id, agent.displayName]));
    const before = { dealer: 0, agent: 0 };
    const after = { dealer: 0, agent: 0 };
    for (const plan of plans) {
      const reversed = new Set(plan.reverse.map((reversal) => reversal.lineId));
      for (const line of plan.active) {
        if (line.countsIn !== value) continue;
        before[line.layer] += cents(line.amountCents);
        if (!reversed.has(line.id)) after[line.layer] += cents(line.amountCents);
      }
      for (const line of plan.create) {
        if (line.countsIn === value) after[line.layer] += cents(line.amountCents);
      }
    }
    const changes = changed.flatMap((plan) => {
      const order = orders.find((row) => row.id === plan.orderId);
      if (!order) return [];
      const ref = {
        id: order.id,
        orderNumber: order.orderNumber,
        customerName: customerName(order.customer),
      };
      const byId = new Map(plan.active.map((line) => [line.id, line]));
      const created = [...plan.create];
      const rows = plan.reverse.flatMap((reversal) => {
        const old = byId.get(reversal.lineId);
        if (!old) return [];
        const index = created.findIndex(
          (line) => line.layer === old.layer && line.orderLineId === old.orderLineId,
        );
        const replacement = index >= 0 ? created.splice(index, 1)[0] : undefined;
        return [
          {
            order: ref,
            layer: old.layer,
            product: { id: old.productId, name: productName.get(old.productId) ?? '' },
            agent: { id: old.agentId, name: agentName.get(old.agentId) ?? '' },
            beforeCents: cents(old.amountCents),
            afterCents: replacement ? cents(replacement.amountCents) : null,
            rateMissing: replacement?.rateMissing ?? false,
          },
        ];
      });
      return [
        ...rows,
        ...created.map((line) => ({
          order: ref,
          layer: line.layer,
          product: { id: line.productId, name: productName.get(line.productId) ?? '' },
          agent: { id: line.agentId, name: agentName.get(line.agentId) ?? '' },
          beforeCents: null,
          afterCents: cents(line.amountCents),
          rateMissing: line.rateMissing,
        })),
      ];
    });
    return { month: value, checksum, beforeCents: before, afterCents: after, changes };
  }

  private async userNames(ids: string[]): Promise<Map<string, string>> {
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, displayName: true },
    });
    return new Map(users.map((user) => [user.id, user.displayName]));
  }
}

/** One live multiplier per agent, month and source (unique in the database). */
export const multiplierKey = (agentId: string, value: IsoMonth, sourceId: string | null): string =>
  `${agentId}|${value}|${sourceId ?? 'any'}`;

/** What a plan would write for one order, in a stable form. */
const fingerprintOf = (plan: OrderPlan): string =>
  JSON.stringify({
    order: plan.orderId,
    reverse: plan.reverse.map((reversal) => `${reversal.lineId}|${reversal.kind}`).sort(),
    create: plan.create
      .map(
        (line) =>
          `${line.layer}|${line.orderLineId}|${line.month}|${line.countsIn}|${line.amountCents}`,
      )
      .sort(),
  });

const activeMissing = (at: Date): Prisma.CommissionLineWhereInput => ({
  month: at,
  kind: 'earn',
  rateMissing: true,
  reversedBy: { is: null },
});

export async function requireOpen(db: Prisma.TransactionClient, value: IsoMonth): Promise<void> {
  const period = await db.commissionPeriod.findUnique({
    where: { month: toDate(monthStart(value)) },
    select: { status: true },
  });
  if (period?.status === 'closed') throw new ApiError('commission_month_closed');
}

async function requireReferences(
  db: Prisma.TransactionClient,
  refs: { agentIds: string[]; productIds: string[]; sourceIds: string[] },
): Promise<void> {
  const unique = (ids: string[]) => [...new Set(ids)];
  const [agents, products, sources] = await Promise.all([
    db.agent.count({ where: { id: { in: unique(refs.agentIds) }, deletedAt: null } }),
    db.product.count({ where: { id: { in: unique(refs.productIds) }, deletedAt: null } }),
    db.leadSource.count({ where: { id: { in: unique(refs.sourceIds) }, deletedAt: null } }),
  ]);
  if (
    agents !== unique(refs.agentIds).length ||
    products !== unique(refs.productIds).length ||
    sources !== unique(refs.sourceIds).length
  ) {
    throw new ApiError('invalid_reference');
  }
}

const multiplierInclude = {
  agent: { select: { id: true, displayName: true } },
  source: { select: { id: true, name: true } },
} satisfies Prisma.AgentMultiplierInclude;

function viewMultiplier(
  row: Prisma.AgentMultiplierGetPayload<{ include: typeof multiplierInclude }>,
): Res<'createMultiplier'> {
  return {
    id: row.id,
    version: row.version,
    agent: { id: row.agent.id, name: row.agent.displayName },
    month: toMonth(row.month),
    source: row.source,
    basisPoints: row.basisPoints,
    note: row.note,
  };
}

function viewLine(row: LineRow): Res<'lines'>['items'][number] {
  return {
    id: row.id,
    layer: row.layer,
    kind: row.kind,
    month: toMonth(row.month),
    earnedMonth: toMonth(row.earnedMonth ?? row.month),
    order: row.order && {
      id: row.order.id,
      orderNumber: row.order.orderNumber,
      customerName: customerName(row.order.customer),
    },
    agent: { id: row.agent.id, name: row.agent.displayName },
    source: row.source,
    product: row.product,
    rateProduct: row.rateProduct,
    quantity: row.quantity,
    tier: row.tier,
    rateCents: row.rateCents === null ? null : cents(row.rateCents),
    basisPoints: row.basisPoints,
    rateMissing: row.rateMissing,
    amountCents: cents(row.amountCents),
    reversesLineId: row.reversesLineId,
    reversed: row.reversedBy !== null,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  };
}
