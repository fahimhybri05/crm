import type { IsoMonth } from './agent-commission.js';
import type { IsoDate } from './dates.js';

/**
 * The commission engine (spec `docs/NEW_PLAN.MD` §7, ADR 0008). Pure functions: the API loads the
 * rows, these decide which commission lines an order should have, and the API writes the
 * difference as new, append-only lines.
 */

export const COMMISSION_MODES = ['own_rate', 'same_as_product', 'flat'] as const;
export type CommissionMode = (typeof COMMISSION_MODES)[number];

export const COMMISSION_LAYERS = ['dealer', 'agent'] as const;
export type CommissionLayer = (typeof COMMISSION_LAYERS)[number];

export const COMMISSION_LINE_KINDS = ['earn', 'void', 'clawback', 'adjustment'] as const;
export type CommissionLineKind = (typeof COMMISSION_LINE_KINDS)[number];

/** A multiplier of 1, in basis points. */
export const UNIT_MULTIPLIER = 10_000;

/** How a product's rate is found (spec §7.2). */
export interface ProductRule {
  id: string;
  mode: CommissionMode;
  /** For `same_as_product`: the product whose rate it uses. */
  refProductId: string | null;
  /** For `flat`: the amount when the rate card has none for this product. */
  flatAmountCents: bigint | null;
}

/** The rate card of an agent, or of a dealer tier. */
export type CardKey = `agent:${string}` | `tier:${number}`;
export const agentCard = (agentId: string): CardKey => `agent:${agentId}`;
export const tierCard = (tier: number): CardKey => `tier:${tier}`;

/** One versioned amount on a rate card. A null amount clears the rate from its date. */
/** A rate card entry. Lists of entries are in the order they were saved. */
export interface RateEntry {
  id: string;
  card: CardKey;
  productId: string;
  /** Null means any source. */
  sourceId: string | null;
  amountCents: bigint | null;
  effectiveFrom: IsoDate;
}

export interface ResolvedRate {
  rateCents: bigint;
  /** No rate is set: the line is $0 and flagged (spec §7.1 rule 6). */
  missing: boolean;
  entryId: string | null;
  /** The product whose rate was used: itself, or the one a `same_as_product` product points at. */
  rateProductId: string;
}

/**
 * The entry in force on a date for one card, product and source scope; null if none. Entries come
 * in the order they were saved, so of two entries from the same date the later one wins: a
 * correction saved the same day replaces the rate, as the rate card shows it.
 */
function entryAt(
  entries: readonly RateEntry[],
  card: CardKey,
  productId: string,
  sourceId: string | null,
  on: IsoDate,
): RateEntry | null {
  let best: RateEntry | null = null;
  for (const entry of entries) {
    if (entry.card !== card || entry.productId !== productId || entry.sourceId !== sourceId) {
      continue;
    }
    if (entry.effectiveFrom > on) continue;
    if (!best || entry.effectiveFrom >= best.effectiveFrom) best = entry;
  }
  return best;
}

/**
 * The rate for one product on a card, on a date: the source's own rate, else the any-source rate.
 * A `same_as_product` product uses its reference product's rate; a `flat` product falls back to its
 * own flat amount. Anything else without a rate is $0 and flagged missing.
 */
export function resolveRate(
  entries: readonly RateEntry[],
  products: ReadonlyMap<string, ProductRule>,
  card: CardKey,
  productId: string,
  sourceId: string | null,
  on: IsoDate,
): ResolvedRate {
  const product = products.get(productId);
  const rateProductId =
    product?.mode === 'same_as_product' && product.refProductId ? product.refProductId : productId;
  const found =
    (sourceId ? entryAt(entries, card, rateProductId, sourceId, on) : null) ??
    entryAt(entries, card, rateProductId, null, on);
  if (found && found.amountCents !== null) {
    return { rateCents: found.amountCents, missing: false, entryId: found.id, rateProductId };
  }
  if (product?.mode === 'flat' && product.flatAmountCents !== null) {
    return { rateCents: product.flatAmountCents, missing: false, entryId: null, rateProductId };
  }
  return { rateCents: 0n, missing: true, entryId: null, rateProductId };
}

export type ProductRuleProblem = 'missing_reference' | 'self_reference' | 'reference_chain';

/**
 * Checks the commission mode of one product against the others: a `same_as_product` product must
 * point at another product that uses its own rate, so there are no cycles and no chains.
 */
export function checkProductRule(
  product: ProductRule,
  products: ReadonlyMap<string, ProductRule>,
): ProductRuleProblem | null {
  if (product.mode !== 'same_as_product') return null;
  if (!product.refProductId) return 'missing_reference';
  if (product.refProductId === product.id) return 'self_reference';
  const target = products.get(product.refProductId);
  if (!target) return 'missing_reference';
  if (target.mode === 'same_as_product') return 'reference_chain';
  // Another product pointing at this one would form a chain once this one points elsewhere.
  for (const other of products.values()) {
    if (other.id !== product.id && other.mode === 'same_as_product') {
      if (other.refProductId === product.id) return 'reference_chain';
    }
  }
  return null;
}

/**
 * The dealer tier for a month's install count. `minimums[i]` is the smallest count of tier i + 1,
 * so `[0, 200, 250]` is tier 1 below 200, tier 2 from 200 and tier 3 from 250.
 */
export function tierFor(count: number, minimums: readonly number[]): number {
  let tier = 1;
  minimums.forEach((minimum, index) => {
    if (count >= minimum) tier = index + 1;
  });
  return tier;
}

export interface Multiplier {
  id: string;
  agentId: string;
  month: IsoMonth;
  /** Null means every source. */
  sourceId: string | null;
  basisPoints: number;
}

/** The agent's multiplier for a month and source: the source's own, else the all-sources one, else 1. */
export function multiplierFor(
  multipliers: readonly Multiplier[],
  agentId: string,
  month: IsoMonth,
  sourceId: string,
): number {
  const of = (source: string | null) =>
    multipliers.find((m) => m.agentId === agentId && m.month === month && m.sourceId === source);
  return (of(sourceId) ?? of(null))?.basisPoints ?? UNIT_MULTIPLIER;
}

/** Rate × quantity × multiplier, in cents, rounded half away from zero. */
export function lineAmount(rateCents: bigint, quantity: number, basisPoints: number): bigint {
  const raw = rateCents * BigInt(quantity) * BigInt(basisPoints);
  const unit = BigInt(UNIT_MULTIPLIER);
  const half = unit / 2n;
  return raw >= 0n ? (raw + half) / unit : -((-raw + half) / unit);
}

/**
 * Service stages that count as installed for commission and for the dealer tier. A disconnect keeps
 * earning: money goes back only when the provider claws back (owner's decision of 2026-12-21).
 */
export const EARNING_STAGES = ['installed', 'disconnected'] as const;
export const earnsCommission = (stage: string): boolean =>
  (EARNING_STAGES as readonly string[]).includes(stage);

/** A line the order should have now. */
export interface DesiredLine {
  layer: CommissionLayer;
  orderLineId: string;
  productId: string;
  rateProductId: string;
  quantity: number;
  month: IsoMonth;
  agentId: string;
  sourceId: string;
  /** Dealer lines only. */
  tier: number | null;
  /** Agent lines only. */
  basisPoints: number | null;
  rateCents: bigint;
  rateMissing: boolean;
  rateEntryId: string | null;
  amountCents: bigint;
}

/**
 * A line as it is written. `month` is the install month it was earned for, which identifies it;
 * `countsIn` is the month its amount counts in: the install month, or the open month it landed in
 * because the install month was already closed (spec §7.5).
 */
export interface PlannedLine extends DesiredLine {
  countsIn: IsoMonth;
}

/** An earn line already written and not reversed. */
export interface ActiveLine extends PlannedLine {
  id: string;
}

export interface OrderForCommission {
  id: string;
  agentId: string;
  /** False for the dealer's own agent (KM): its orders earn the dealer only (spec §7.1 rule 5). */
  agentEarnsPayout: boolean;
  sourceId: string;
  installDate: IsoDate | null;
  /** The order's stage counts as installed, and the order is not deleted. */
  installed: boolean;
  /** The provider took its commission back (commission status `clawed_back`). */
  providerClawedBack: boolean;
  lines: readonly { id: string; productId: string; quantity: number }[];
}

export interface CommissionContext {
  entries: readonly RateEntry[];
  products: ReadonlyMap<string, ProductRule>;
  multipliers: readonly Multiplier[];
  /** The dealer tier of each month that has installs. */
  tierOf: (month: IsoMonth) => number;
}

/**
 * The lines an order should have: one dealer line and, unless the agent is the dealer's own, one
 * agent line per product line, priced at the rates in force on the install date, in the install
 * month. None while the order is not installed.
 */
export function desiredLines(order: OrderForCommission, context: CommissionContext): DesiredLine[] {
  if (!order.installed || !order.installDate || order.providerClawedBack) return [];
  const on = order.installDate;
  const month = on.slice(0, 7);
  const tier = context.tierOf(month);
  return order.lines.flatMap((line) => {
    const base = {
      orderLineId: line.id,
      productId: line.productId,
      quantity: line.quantity,
      month,
      agentId: order.agentId,
      sourceId: order.sourceId,
    };
    const dealer = resolveRate(
      context.entries,
      context.products,
      tierCard(tier),
      line.productId,
      null,
      on,
    );
    const lines: DesiredLine[] = [
      {
        ...base,
        layer: 'dealer',
        rateProductId: dealer.rateProductId,
        tier,
        basisPoints: null,
        rateCents: dealer.rateCents,
        rateMissing: dealer.missing,
        rateEntryId: dealer.entryId,
        amountCents: lineAmount(dealer.rateCents, line.quantity, UNIT_MULTIPLIER),
      },
    ];
    if (order.agentEarnsPayout) {
      const agent = resolveRate(
        context.entries,
        context.products,
        agentCard(order.agentId),
        line.productId,
        order.sourceId,
        on,
      );
      const basisPoints = multiplierFor(context.multipliers, order.agentId, month, order.sourceId);
      lines.push({
        ...base,
        layer: 'agent',
        rateProductId: agent.rateProductId,
        tier: null,
        basisPoints,
        rateCents: agent.rateCents,
        rateMissing: agent.missing,
        rateEntryId: agent.entryId,
        amountCents: lineAmount(agent.rateCents, line.quantity, basisPoints),
      });
    }
    return lines;
  });
}

/**
 * What makes two lines the same. Rates are left out unless `withRate`, so a rate change never
 * reprices a written line by itself: only "Recalculate month" does (spec §7.2, effective dating).
 * A tier or multiplier change does reprice, because it is part of the identity.
 */
export function lineIdentity(line: DesiredLine, withRate = false): string {
  return [
    line.layer,
    line.orderLineId,
    line.productId,
    line.quantity,
    line.month,
    line.agentId,
    line.sourceId,
    line.tier ?? '-',
    line.basisPoints ?? '-',
    ...(withRate ? [line.rateCents.toString(), line.rateMissing ? 'missing' : 'set'] : []),
  ].join('|');
}

export interface Reversal {
  lineId: string;
  kind: 'void' | 'clawback';
  /** The month the reversal counts in. */
  month: IsoMonth;
}

export interface CommissionPlan {
  create: PlannedLine[];
  reverse: Reversal[];
}

export interface PlanOptions {
  /** A month whose lines may still change: not closed. */
  isMonthOpen: (month: IsoMonth) => boolean;
  /**
   * The open month changes to closed months count in: the current month, or the first open month
   * after it when the current month is closed too.
   */
  adjustmentMonth: IsoMonth;
  /**
   * "Recalculate month": a line earned for this month whose rate changed is replaced too. Lines
   * earned for other months, such as those of a closed month that landed here, keep their rates.
   */
  reprice?: IsoMonth;
  /**
   * Business rule `agentCommission.clawback` = keep: an agent keeps pay already written when the
   * order stops counting as installed. Other changes, such as a new agent or product, still apply.
   */
  agentKeepsOnReversal?: boolean;
  /** The order no longer counts as installed, or the provider took the commission back. */
  orderStoppedEarning?: boolean;
}

/**
 * The difference between the lines an order has and the lines it should have. A line that is no
 * longer wanted is voided while the month it counts in is open (spec §17 G8), else taken back by a
 * clawback in the adjustment month. A new line counts in its install month while that month is
 * open, else in the adjustment month. A line that is still wanted is kept as written.
 */
export function planCommission(
  active: readonly ActiveLine[],
  desired: readonly DesiredLine[],
  options: PlanOptions,
): CommissionPlan {
  const repriced = (line: DesiredLine): boolean => line.month === options.reprice;
  const wanted = new Map<string, DesiredLine[]>();
  for (const line of desired) {
    const key = lineIdentity(line, repriced(line));
    wanted.set(key, [...(wanted.get(key) ?? []), line]);
  }
  const reverse: Reversal[] = [];
  for (const line of active) {
    const key = lineIdentity(line, repriced(line));
    const same = wanted.get(key);
    if (same && same.length > 0) {
      same.shift();
      continue;
    }
    const keeps =
      line.layer === 'agent' &&
      options.agentKeepsOnReversal === true &&
      options.orderStoppedEarning === true;
    if (keeps) continue;
    reverse.push(
      options.isMonthOpen(line.countsIn)
        ? { lineId: line.id, kind: 'void', month: line.countsIn }
        : { lineId: line.id, kind: 'clawback', month: options.adjustmentMonth },
    );
  }
  const create = keepRates([...wanted.values()].flat(), active, reverse, repriced).map((line) => ({
    ...line,
    countsIn: options.isMonthOpen(line.month) ? line.month : options.adjustmentMonth,
  }));
  return { create, reverse };
}

/**
 * Whether the order's agent earns a payout on it. While the install month is open this is the
 * agent's setting now. Once it is closed, an agent who already has lines on the order keeps the
 * standing they had when the month closed, so changing the setting later reprices no closed month
 * (ADR 0008). An agent with no lines on the order yet, such as a newly credited one, follows the
 * setting now.
 */
export function earnsPayoutOn(
  order: { agentId: string; agentEarnsPayout: boolean },
  active: readonly Pick<ActiveLine, 'layer' | 'agentId'>[],
  installMonthClosed: boolean,
): boolean {
  if (!installMonthClosed) return order.agentEarnsPayout;
  const own = active.filter((line) => line.agentId === order.agentId);
  if (own.length === 0) return order.agentEarnsPayout;
  return own.some((line) => line.layer === 'agent');
}

/** The pricing card a line was read from: a dealer tier, or an agent and source. */
const cardOf = (line: DesiredLine): string =>
  line.layer === 'dealer' ? `dealer|${line.tier ?? '-'}` : `agent|${line.agentId}|${line.sourceId}`;

/**
 * A line replaced for another reason, such as a multiplier or quantity change, keeps the rate it
 * was written with when it is read from the same card for the same product. Only "Recalculate
 * month" picks up a rate entered later, so a $0 "rate missing" line is never priced without the
 * preview the owner asked for.
 */
function keepRates(
  create: readonly DesiredLine[],
  active: readonly ActiveLine[],
  reverse: readonly Reversal[],
  repriced: (line: DesiredLine) => boolean,
): DesiredLine[] {
  const reversed = new Set(reverse.map((reversal) => reversal.lineId));
  const pool = active.filter((line) => reversed.has(line.id));
  return create.map((line) => {
    if (repriced(line)) return line;
    const index = pool.findIndex(
      (old) =>
        old.layer === line.layer &&
        old.orderLineId === line.orderLineId &&
        old.rateProductId === line.rateProductId &&
        old.month === line.month &&
        cardOf(old) === cardOf(line),
    );
    if (index < 0) return line;
    const [old] = pool.splice(index, 1);
    if (!old) return line;
    return {
      ...line,
      rateCents: old.rateCents,
      rateMissing: old.rateMissing,
      rateEntryId: old.rateEntryId,
      amountCents: lineAmount(old.rateCents, line.quantity, line.basisPoints ?? UNIT_MULTIPLIER),
    };
  });
}
