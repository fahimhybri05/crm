import { loadPolicy, type ActivePolicy, type Prisma, type PrismaClient } from '@crm/db';
import {
  addMonths,
  businessPolicySchema,
  desiredLines,
  EARNING_STAGES,
  earnsCommission,
  earnsPayoutOn,
  monthStart,
  planCommission,
  tierFor,
  type ActiveLine,
  type BusinessPolicy,
  type CardKey,
  type CommissionPlan,
  type PlannedLine,
  type IsoDate,
  type IsoMonth,
  type Multiplier,
  type ProductRule,
  type RateEntry,
} from '@crm/domain';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { SYSTEM_ACTOR, type Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { addDays, businessToday, toDate, toIsoDate } from '../common/format.js';
import { PolicyService } from '../common/policy.service.js';
import { CONFIG, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';

type Db = Prisma.TransactionClient;

const ORDER_BATCH = 200;
const MAX_ORDERS_PER_PASS = 5000;

/** Rates, product rules and multipliers: everything that prices a line, loaded once per pass. */
export interface PricingContext {
  today: IsoDate;
  policy: { version: number; config: BusinessPolicy };
  entries: RateEntry[];
  products: Map<string, ProductRule>;
  multipliers: Multiplier[];
  closedMonths: Set<IsoMonth>;
  /** Tiers already counted in this pass. */
  tiers: Map<IsoMonth, number>;
  /** The policy in force at the end of each month (or today), loaded once per pass. */
  monthPolicies: Map<IsoMonth, ActivePolicy>;
}

export interface SyncOptions {
  /** "Recalculate month": replace lines earned for this month whose rate changed. */
  reprice?: IsoMonth;
  /** Price installs from before the commission start date too. */
  includeHistory?: boolean;
  /** Only report the plan; write nothing. */
  dryRun?: boolean;
}

export interface OrderPlan extends CommissionPlan {
  orderId: string;
  active: ActiveLine[];
}

/**
 * A month the pass took for open was closed meanwhile. Nothing is written; the order stays due and
 * is synced again with a fresh context, so its change lands in the adjustment month.
 */
export class StaleContext extends ApiError {
  constructor() {
    super('version_conflict', 'A commission month was closed meanwhile. Try again.');
  }
}

const month = (date: Date): IsoMonth => toIsoDate(date).slice(0, 7);
const monthRange = (value: IsoMonth) => ({
  gte: toDate(monthStart(value)),
  lt: toDate(monthStart(addMonths(value, 1))),
});

const orderSelect = {
  id: true,
  version: true,
  updatedAt: true,
  commissionRev: true,
  agentId: true,
  sourceId: true,
  installDate: true,
  serviceStatus: true,
  commissionStatus: true,
  deletedAt: true,
  agent: { select: { earnsPayout: true } },
  lines: {
    where: { deletedAt: null },
    select: {
      id: true,
      productId: true,
      quantity: true,
      agentAmountCents: true,
      dealerAmountCents: true,
    },
  },
  _count: { select: { commissionLines: true } },
} satisfies Prisma.OrderSelect;
type OrderRow = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;

const activeWhere = (orderId: string): Prisma.CommissionLineWhereInput => ({
  orderId,
  kind: 'earn',
  reversedBy: { is: null },
});

/**
 * Keeps every order's commission lines equal to what its current state earns (spec §7.5,
 * ADR 0008). Lines are append-only: a change is written as a void (open month) or a clawback
 * (closed month) plus new lines. A rate change alone never reprices a written line.
 */
@Injectable()
export class CommissionEngine {
  private readonly logger = new Logger(CommissionEngine.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PolicyService) private readonly policies: PolicyService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** One worker pass: orders that changed since their last sync, then months to reprice. */
  async sweep(): Promise<{ orders: number; months: number }> {
    if (!(await this.ensureStarted())) return { orders: 0, months: 0 };
    const touched = new Set<IsoMonth>();
    const orders = await this.syncChangedOrders(touched);
    await this.flagTierChanges(touched);
    const months = await this.syncFlaggedMonths();
    return { orders, months };
  }

  /**
   * Decision of 2026-12-21: installs from the day the engine is deployed earn lines by themselves.
   * The first pass records that day as a new policy version; the Super Admin can change it.
   */
  private async ensureStarted(): Promise<boolean> {
    const { today, policy } = await this.policies.current(this.prisma);
    if (policy.config.commission.startsOn !== null) return true;
    await this.prisma.$transaction(async (tx) => {
      const latest = await tx.policyVersion.findFirst({
        orderBy: { version: 'desc' },
        select: { version: true, config: true },
      });
      const current = await this.policies.current(tx);
      if (!latest || current.policy.config.commission.startsOn !== null) return;
      // A version saved before the start date existed may come into force later: keep the date.
      const earlier = await tx.policyVersion.findMany({
        orderBy: { version: 'desc' },
        select: { config: true },
      });
      const known = earlier
        .map((row) => businessPolicySchema.safeParse(row.config).data?.commission.startsOn ?? null)
        .find((date) => date !== null);
      const config = {
        ...current.policy.config,
        commission: { ...current.policy.config.commission, startsOn: known ?? today },
      };
      await tx.policyVersion.create({
        data: {
          version: latest.version + 1,
          effectiveFrom: toDate(today),
          config,
          reason: 'Commission lines start on the day the commission engine was deployed.',
          createdById: SYSTEM_ACTOR.userId,
        },
      });
      await audit(tx, SYSTEM_ACTOR, 'policy.created', 'policy', String(latest.version + 1), {
        effectiveFrom: today,
        reason: 'commission start date',
      });
    });
    this.logger.log(`Commission lines start on ${today}`);
    return true;
  }

  private async syncChangedOrders(touched: Set<IsoMonth>): Promise<number> {
    let done = 0;
    let cursor: string | undefined;
    let context = await this.loadContext(this.prisma);
    while (done < MAX_ORDERS_PER_PASS) {
      const batch = await this.prisma.order.findMany({
        where: {
          OR: [
            { commissionSyncedVersion: null },
            // The synced version only ever trails the order's own version.
            { commissionSyncedVersion: { lt: this.prisma.order.fields.version } },
          ],
          ...(cursor && { id: { gt: cursor } }),
        },
        orderBy: { id: 'asc' },
        take: ORDER_BATCH,
        select: { id: true },
      });
      for (const { id } of batch) {
        try {
          const plan = await this.prisma.$transaction((tx) => this.syncOrder(tx, id, context));
          if (plan) {
            for (const line of plan.create) touched.add(line.month);
            for (const reversal of plan.reverse) touched.add(reversal.month);
          }
        } catch (error) {
          if (error instanceof StaleContext) {
            context = await this.loadContext(this.prisma);
            continue;
          }
          this.logger.error(
            `Could not update the commission lines of order ${id}`,
            error instanceof Error ? error.stack : error,
          );
        }
        done += 1;
      }
      cursor = batch.at(-1)?.id;
      if (batch.length < ORDER_BATCH) break;
      context = await this.loadContext(this.prisma);
    }
    return done;
  }

  /**
   * A month whose install count, or the policy's tier minimums, moved it into another tier has its
   * dealer lines repriced. Every open month is checked, so a policy version that comes into force
   * later is picked up without anyone flagging the month.
   */
  private async flagTierChanges(touched: Set<IsoMonth>): Promise<void> {
    const open = await this.prisma.commissionPeriod.findMany({
      where: { status: 'open', deletedAt: null },
      select: { month: true },
    });
    const months = new Set([...touched, ...open.map((period) => month(period.month))]);
    if (months.size === 0) return;
    const context = await this.loadContext(this.prisma);
    for (const value of months) {
      if (context.closedMonths.has(value)) continue;
      const tier = await this.tierOf(this.prisma, context, value);
      const stale = await this.prisma.commissionLine.count({
        where: {
          // Lines earned for this month. Lines of a closed month that landed here keep its tier.
          OR: [{ month: monthRange(value), earnedMonth: null }, { earnedMonth: monthRange(value) }],
          layer: 'dealer',
          kind: 'earn',
          reversedBy: { is: null },
          tier: { not: tier },
        },
      });
      if (stale > 0) await flagMonth(this.prisma, value);
    }
  }

  private async syncFlaggedMonths(): Promise<number> {
    const periods = await this.prisma.commissionPeriod.findMany({
      where: { needsSync: true, deletedAt: null, status: 'open' },
      select: { id: true, month: true, version: true },
    });
    for (const period of periods) {
      const value = month(period.month);
      try {
        if (!(await this.syncMonth(value))) continue;
        // Cleared only if nothing flagged the month again while it ran.
        await this.prisma.commissionPeriod.updateMany({
          where: { id: period.id, version: period.version },
          data: { needsSync: false, version: { increment: 1 } },
        });
      } catch (error) {
        this.logger.error(
          `Could not reprice commission month ${value}`,
          error instanceof Error ? error.stack : error,
        );
      }
    }
    return periods.length;
  }

  /**
   * Brings every order of a month up to date at the month's current tier and multipliers. One
   * failing order does not hold up the others; the month stays flagged and is retried.
   */
  async syncMonth(value: IsoMonth): Promise<boolean> {
    let context = await this.loadContext(this.prisma);
    let complete = true;
    for (const id of await monthOrderIds(this.prisma, value)) {
      try {
        const plan = await this.prisma.$transaction((tx) => this.syncOrder(tx, id, context));
        if (!plan) complete = false;
      } catch (error) {
        complete = false;
        if (error instanceof StaleContext) {
          context = await this.loadContext(this.prisma);
          continue;
        }
        this.logger.error(
          `Could not reprice order ${id} in commission month ${value}`,
          error instanceof Error ? error.stack : error,
        );
      }
    }
    return complete;
  }

  /**
   * Plans an order's lines and, unless `dryRun`, writes them. Returns null when another process
   * is working on the order, which then stays due for the next pass.
   */
  async syncOrder(
    tx: Db,
    orderId: string,
    context: PricingContext,
    options: SyncOptions = {},
  ): Promise<OrderPlan | null> {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: orderSelect });
    if (!order) return null;
    const active = await loadActive(tx, orderId);
    const installDate = order.installDate ? toIsoDate(order.installDate) : null;
    const { startsOn } = context.policy.config.commission;
    const inCommission =
      installDate !== null &&
      (order._count.commissionLines > 0 ||
        options.includeHistory === true ||
        (startsOn !== null && installDate >= startsOn));
    const earning = order.deletedAt === null && earnsCommission(order.serviceStatus);
    const providerClawedBack = order.commissionStatus === 'clawed_back';
    const installMonth = installDate?.slice(0, 7) ?? null;
    const tier = inCommission && installMonth ? await this.tierOf(tx, context, installMonth) : 1;
    const legacy = await legacyPay(tx, orderId);
    const earnsPayout = earnsPayoutOn(
      { agentId: order.agentId, agentEarnsPayout: order.agent.earnsPayout },
      active,
      installMonth !== null && context.closedMonths.has(installMonth),
    );
    const desired = (
      inCommission
        ? desiredLines(
            toEngineOrder(order, installDate, earning, providerClawedBack, earnsPayout),
            {
              entries: context.entries,
              products: context.products,
              multipliers: context.multipliers,
              tierOf: () => tier,
              manualAmounts: context.policy.config.commission.manualAmounts,
            },
          )
        : []
    ).filter((line) => !(legacy.owned && line.layer === 'agent'));
    const stoppedEarning = !earning || providerClawedBack;
    const plan = planCommission(active, desired, {
      isMonthOpen: (value) => !context.closedMonths.has(value),
      adjustmentMonth: adjustmentMonth(context),
      ...(options.reprice && { reprice: options.reprice }),
      agentKeepsOnReversal: context.policy.config.agentCommission.clawback === 'keep',
      orderStoppedEarning: stoppedEarning,
    });
    if (options.dryRun) return { ...plan, orderId, active };
    if (!(await claim(tx, order))) return null;
    await requireMonthsOpen(tx, plan);
    const policyVersion = installMonth
      ? (await this.policyOf(tx, context, installMonth)).version
      : context.policy.version;
    await writePlan(tx, order.id, plan, active, policyVersion, options);
    if (
      legacy.owned &&
      stoppedEarning &&
      context.policy.config.agentCommission.clawback === 'deduct'
    ) {
      await takeBackLegacyPay(tx, orderId, legacy, context);
    }
    return { ...plan, orderId, active };
  }

  /**
   * The tier of a month: frozen when the month is closed, else from the install count now, with
   * the tier rules of the policy in force in that month.
   */
  async tierOf(db: Db, context: PricingContext, value: IsoMonth): Promise<number> {
    const known = context.tiers.get(value);
    if (known !== undefined) return known;
    const period = await db.commissionPeriod.findUnique({
      where: { month: toDate(monthStart(value)) },
      select: { finalTier: true },
    });
    const { config } = await this.policyOf(db, context, value);
    const tier =
      period?.finalTier ??
      tierFor(
        await installCount(db, value, config.commission.tierCountUnit),
        config.commission.tierMinimums,
      );
    context.tiers.set(value, tier);
    return tier;
  }

  /** The policy in force on the last day of a month, or today for the current month. */
  async policyOf(db: Db, context: PricingContext, value: IsoMonth): Promise<ActivePolicy> {
    const known = context.monthPolicies.get(value);
    if (known) return known;
    const lastDay = addDays(monthStart(addMonths(value, 1)), -1);
    const policy = await loadPolicy(db, lastDay < context.today ? lastDay : context.today);
    context.monthPolicies.set(value, policy);
    return policy;
  }

  async loadContext(db: Db): Promise<PricingContext> {
    const { today, policy } = await this.policies.current(db);
    const [entries, products, multipliers, closed] = await Promise.all([
      db.rateCardEntry.findMany({
        // In the order they were saved: a same-day correction wins (see `resolveRate`).
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          cardKey: true,
          productId: true,
          sourceId: true,
          amountCents: true,
          effectiveFrom: true,
        },
      }),
      db.product.findMany({
        select: {
          id: true,
          commissionMode: true,
          commissionRefProductId: true,
          flatAmountCents: true,
        },
      }),
      db.agentMultiplier.findMany({
        where: { deletedAt: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, agentId: true, month: true, sourceId: true, basisPoints: true },
      }),
      db.commissionPeriod.findMany({
        where: { status: 'closed', deletedAt: null },
        select: { month: true },
      }),
    ]);
    return {
      today,
      policy,
      entries: entries.map((entry) => ({
        id: entry.id,
        card: entry.cardKey as CardKey,
        productId: entry.productId,
        sourceId: entry.sourceId,
        amountCents: entry.amountCents,
        effectiveFrom: toIsoDate(entry.effectiveFrom),
      })),
      products: new Map(
        products.map((product) => [
          product.id,
          {
            id: product.id,
            mode: product.commissionMode,
            refProductId: product.commissionRefProductId,
            flatAmountCents: product.flatAmountCents,
          },
        ]),
      ),
      multipliers: multipliers.map((row) => ({ ...row, month: month(row.month) })),
      closedMonths: new Set(closed.map((row) => month(row.month))),
      tiers: new Map(),
      monthPolicies: new Map(),
    };
  }

  /** The business month today, in the business time zone. */
  currentMonth(): IsoMonth {
    return businessToday(this.config.businessTimeZone).slice(0, 7);
  }
}

/** The month changes to closed months count in: this month, or the first open one after it. */
export function adjustmentMonth(context: PricingContext): IsoMonth {
  let value = context.today.slice(0, 7);
  while (context.closedMonths.has(value)) value = addMonths(value, 1);
  return value;
}

function toEngineOrder(
  order: OrderRow,
  installDate: IsoDate | null,
  installed: boolean,
  providerClawedBack: boolean,
  agentEarnsPayout: boolean,
) {
  return {
    id: order.id,
    agentId: order.agentId,
    agentEarnsPayout,
    sourceId: order.sourceId,
    installDate,
    installed,
    providerClawedBack,
    lines: order.lines,
  };
}

async function loadActive(tx: Db, orderId: string): Promise<ActiveLine[]> {
  const rows = await tx.commissionLine.findMany({ where: activeWhere(orderId) });
  return rows.flatMap((row) =>
    row.orderLineId && row.productId && row.quantity !== null && row.rateCents !== null
      ? [
          {
            id: row.id,
            layer: row.layer,
            orderLineId: row.orderLineId,
            productId: row.productId,
            rateProductId: row.rateProductId ?? row.productId,
            quantity: row.quantity,
            month: month(row.earnedMonth ?? row.month),
            countsIn: month(row.month),
            agentId: row.agentId,
            sourceId: row.sourceId ?? '',
            tier: row.tier,
            basisPoints: row.basisPoints,
            rateCents: row.rateCents,
            rateMissing: row.rateMissing,
            rateEntryId: row.rateEntryId,
            amountCents: row.amountCents,
            manual: row.manual,
          },
        ]
      : [],
  );
}

/**
 * Every month the plan writes into must still be open, read again inside the order's transaction.
 * The database refuses a line in a closed month too (trigger `commission_lines_month_open`), so a
 * close that commits after this check still never gets a line.
 */
async function requireMonthsOpen(tx: Db, plan: CommissionPlan): Promise<void> {
  const months = new Set([
    ...plan.create.map((line) => line.countsIn),
    ...plan.reverse.map((reversal) => reversal.month),
  ]);
  if (months.size === 0) return;
  const closed = await tx.commissionPeriod.count({
    where: {
      status: 'closed',
      deletedAt: null,
      month: { in: [...months].map((value) => toDate(monthStart(value))) },
    },
  });
  if (closed > 0) throw new StaleContext();
}

/** Takes the order for this process; false if another one took it first. */
async function claim(tx: Db, order: OrderRow): Promise<boolean> {
  const { count } = await tx.order.updateMany({
    // The version too: a change saved since the order was read is synced on the next pass.
    where: { id: order.id, commissionRev: order.commissionRev, version: order.version },
    data: {
      commissionRev: { increment: 1 },
      commissionSyncedVersion: order.version,
      // Commission bookkeeping is not a change to the order: keep its "last changed" time.
      updatedAt: order.updatedAt,
    },
  });
  return count === 1;
}

async function writePlan(
  tx: Db,
  orderId: string,
  plan: CommissionPlan,
  active: readonly ActiveLine[],
  policyVersion: number,
  options: SyncOptions,
): Promise<void> {
  const byId = new Map(active.map((line) => [line.id, line]));
  const months = new Set<IsoMonth>();
  const reason = options.reprice ? 'Month recalculated' : null;
  for (const reversal of plan.reverse) {
    const line = byId.get(reversal.lineId);
    if (!line) continue;
    months.add(reversal.month);
    await tx.commissionLine.create({
      data: {
        ...lineData(orderId, { ...line, countsIn: reversal.month }, policyVersion),
        kind: reversal.kind,
        amountCents: -line.amountCents,
        reversesLineId: line.id,
        reason:
          reason ??
          (reversal.kind === 'void'
            ? 'The order changed'
            : 'The order changed after its month closed'),
      },
    });
  }
  for (const line of plan.create) {
    months.add(line.countsIn);
    await tx.commissionLine.create({
      data: { ...lineData(orderId, line, policyVersion), kind: 'earn', reason },
    });
  }
  for (const value of months) await ensurePeriod(tx, value);
}

const lineData = (orderId: string, line: PlannedLine, policyVersion: number) => ({
  layer: line.layer,
  orderId,
  orderLineId: line.orderLineId,
  agentId: line.agentId,
  sourceId: line.sourceId,
  productId: line.productId,
  rateProductId: line.rateProductId,
  quantity: line.quantity,
  month: toDate(monthStart(line.countsIn)),
  earnedMonth: line.countsIn === line.month ? null : toDate(monthStart(line.month)),
  tier: line.tier,
  rateCents: line.rateCents,
  basisPoints: line.basisPoints,
  rateMissing: line.rateMissing,
  rateEntryId: line.rateEntryId,
  amountCents: line.amountCents,
  manual: line.manual,
  policyVersion,
  createdById: SYSTEM_ACTOR.userId,
});

async function ensurePeriod(db: Db, value: IsoMonth, actor: Actor = SYSTEM_ACTOR): Promise<void> {
  await db.commissionPeriod.upsert({
    where: { month: toDate(monthStart(value)) },
    create: { month: toDate(monthStart(value)), createdById: actor.userId },
    update: {},
  });
}

/** Asks the worker to reprice a whole month, for example after a multiplier changed. */
export async function flagMonth(
  db: Db,
  value: IsoMonth,
  actor: Actor = SYSTEM_ACTOR,
): Promise<void> {
  await db.commissionPeriod.upsert({
    where: { month: toDate(monthStart(value)) },
    create: { month: toDate(monthStart(value)), needsSync: true, createdById: actor.userId },
    update: { needsSync: true, version: { increment: 1 } },
  });
}

/** What the dealer tier counts: installed orders, or their product lines, in the install month. */
export async function installCount(
  db: Db,
  value: IsoMonth,
  unit: BusinessPolicy['commission']['tierCountUnit'],
): Promise<number> {
  const where = {
    deletedAt: null,
    serviceStatus: { in: [...EARNING_STAGES] },
    installDate: monthRange(value),
  } satisfies Prisma.OrderWhereInput;
  if (unit === 'orders') return db.order.count({ where });
  return db.orderLine.count({ where: { deletedAt: null, order: where } });
}

/** The orders of a month: installed in it, or with lines still counting in or earned for it. */
export function monthOrderWhere(value: IsoMonth): Prisma.OrderWhereInput {
  const range = monthRange(value);
  const live = { kind: 'earn', reversedBy: { is: null } } satisfies Prisma.CommissionLineWhereInput;
  return {
    OR: [
      { installDate: range },
      { commissionLines: { some: { ...live, month: range } } },
      { commissionLines: { some: { ...live, earnedMonth: range } } },
    ],
  };
}

/** The ids of the month's orders (see `monthOrderWhere`). */
export async function monthOrderIds(db: Db, value: IsoMonth): Promise<string[]> {
  const rows = await db.order.findMany({
    where: monthOrderWhere(value),
    orderBy: { id: 'asc' },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}

interface LegacyPay {
  /** The agent's pay for the order is still on the ledger of ADR 0004, not in commission lines. */
  owned: boolean;
  agentId: string | null;
  netCents: bigint;
}

/**
 * Pay posted to the agent ledger before the commission engine (ADR 0004). While it stands, the
 * order gets no agent lines, so the agent is never paid twice for it.
 */
async function legacyPay(tx: Db, orderId: string): Promise<LegacyPay> {
  const rows = await tx.agentLedgerEntry.groupBy({
    by: ['agentId', 'kind'],
    where: { orderId, kind: { in: ['earned', 'clawback'] } },
    _sum: { amountCents: true },
  });
  // The old poster paid an order once, ever (key `agent-pay:earned:<order id>`), to one agent. An
  // order it paid stays on that ledger even after the pay was taken back, as the poster never
  // paid it again either.
  const earned = rows.find((row) => row.kind === 'earned');
  const net = rows.reduce((sum, row) => sum + (row._sum.amountCents ?? 0n), 0n);
  return { owned: earned !== undefined, agentId: earned?.agentId ?? null, netCents: net };
}

/** Takes legacy pay back as the old poster did, once per order (same idempotency key). */
async function takeBackLegacyPay(
  tx: Db,
  orderId: string,
  legacy: LegacyPay,
  context: PricingContext,
): Promise<void> {
  if (!legacy.agentId || legacy.netCents <= 0n) return;
  const key = `agent-pay:clawback:${orderId}`;
  const taken = await tx.agentLedgerEntry.findUnique({ where: { idempotencyKey: key } });
  if (taken) return;
  await tx.agentLedgerEntry.create({
    data: {
      agentId: legacy.agentId,
      kind: 'clawback',
      amountCents: -legacy.netCents,
      orderId,
      period: toDate(monthStart(context.today)),
      occurredOn: toDate(context.today),
      reason: 'The order no longer earns (pay posted before the commission engine)',
      policyVersion: context.policy.version,
      idempotencyKey: key,
      createdById: SYSTEM_ACTOR.userId,
    },
  });
}
