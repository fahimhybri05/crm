import type { IsoDate } from './dates.js';

/** What a row in the agent pay ledger records. The sign of the amount follows the kind. */
export const LEDGER_KINDS = ['earned', 'clawback', 'adjustment', 'payment'] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

/** A business month, formatted YYYY-MM. */
export type IsoMonth = string;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const isIsoMonth = (value: string): value is IsoMonth => MONTH.test(value);

/** The first day of the month a business date falls in. Ledger periods are stored this way. */
export const monthStart = (date: IsoDate | IsoMonth): IsoDate => `${date.slice(0, 7)}-01`;

export function addMonths(month: IsoMonth, count: number): IsoMonth {
  const [year, index] = month.split('-').map(Number) as [number, number];
  const total = year * 12 + (index - 1) + count;
  return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** Every month from `from` to `to`, both included, oldest first. */
export function monthsBetween(from: IsoMonth, to: IsoMonth): IsoMonth[] {
  const months: IsoMonth[] = [];
  for (let month = from; month <= to; month = addMonths(month, 1)) months.push(month);
  return months;
}

export interface AgentRateRow {
  id: string;
  /** Null for the default rate card. */
  agentId: string | null;
  productId: string;
  amountCents: bigint;
  effectiveFrom: IsoDate;
}

/**
 * The rate for one product on a date: the agent's own rate in force on that date, else the
 * default rate card's, else null. A rate is in force from its effective date until a later one.
 */
export function pickRate(
  rates: readonly AgentRateRow[],
  agentId: string,
  productId: string,
  on: IsoDate,
): AgentRateRow | null {
  const latest = (scope: string | null): AgentRateRow | null =>
    rates
      .filter((r) => r.agentId === scope && r.productId === productId && r.effectiveFrom <= on)
      .reduce<AgentRateRow | null>(
        (best, rate) => (best && best.effectiveFrom >= rate.effectiveFrom ? best : rate),
        null,
      );
  return latest(agentId) ?? latest(null);
}

export interface EarnLine {
  productId: string;
  quantity: number;
}

/** One line of an earned amount, kept with the ledger row to show how it was calculated. */
export interface EarnedLine {
  productId: string;
  quantity: number;
  rateId: string;
  /** Cents as text, because JSON has no 64-bit integers. */
  rateCents: string;
  amountCents: string;
}

export type EarnResult =
  | { ok: true; amountCents: bigint; lines: EarnedLine[] }
  | { ok: false; missingProductIds: string[] };

/**
 * What an agent earns for an installed order: each line's rate times its quantity, using the
 * rates in force on the install date. If any product has no rate, nothing is earned yet, so an
 * order is never paid short.
 */
export function earnedForOrder(
  rates: readonly AgentRateRow[],
  agentId: string,
  installDate: IsoDate,
  lines: readonly EarnLine[],
): EarnResult {
  const earned: EarnedLine[] = [];
  const missing = new Set<string>();
  let total = 0n;
  for (const line of lines) {
    const rate = pickRate(rates, agentId, line.productId, installDate);
    if (!rate) {
      missing.add(line.productId);
      continue;
    }
    const amount = rate.amountCents * BigInt(line.quantity);
    total += amount;
    earned.push({
      productId: line.productId,
      quantity: line.quantity,
      rateId: rate.id,
      rateCents: rate.amountCents.toString(),
      amountCents: amount.toString(),
    });
  }
  if (missing.size > 0) return { ok: false, missingProductIds: [...missing] };
  return { ok: true, amountCents: total, lines: earned };
}

export interface PeriodTotal {
  /** First day of the month. */
  period: IsoDate;
  kind: LedgerKind;
  /** Signed, as stored in the ledger. */
  amountCents: bigint;
}

/** One month of an agent's pay. Clawbacks and payments are shown as positive amounts. */
export interface StatementRow {
  month: IsoMonth;
  openingCents: bigint;
  earnedCents: bigint;
  clawbackCents: bigint;
  /** Signed: positive adds to what the agent is owed. */
  adjustmentCents: bigint;
  paidCents: bigint;
  /** Still owed to the agent at the end of the month; negative when the agent was overpaid. */
  closingCents: bigint;
}

/**
 * Month-by-month pay from the ledger totals. Each month opens with the previous month's
 * closing balance; `openingCents` is the balance before the first month.
 */
export function monthlyStatement(
  openingCents: bigint,
  months: readonly IsoMonth[],
  totals: readonly PeriodTotal[],
): StatementRow[] {
  let balance = openingCents;
  return months.map((month) => {
    const period = monthStart(month);
    const sum = (kind: LedgerKind): bigint =>
      totals
        .filter((t) => t.period === period && t.kind === kind)
        .reduce((acc, t) => acc + t.amountCents, 0n);
    const earned = sum('earned');
    const clawback = sum('clawback');
    const adjustment = sum('adjustment');
    const payment = sum('payment');
    const row: StatementRow = {
      month,
      openingCents: balance,
      earnedCents: earned,
      clawbackCents: -clawback,
      adjustmentCents: adjustment,
      paidCents: -payment,
      closingCents: balance + earned + clawback + adjustment + payment,
    };
    balance = row.closingCents;
    return row;
  });
}
