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

/**
 * One line of an earned amount, kept with ledger rows posted before the commission engine
 * (ADR 0008) to show how they were calculated.
 */
export interface EarnedLine {
  productId: string;
  quantity: number;
  rateId: string;
  /** Cents as text, because JSON has no 64-bit integers. */
  rateCents: string;
  amountCents: string;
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
