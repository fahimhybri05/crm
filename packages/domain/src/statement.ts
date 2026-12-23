import { classifyAccountNumber, isOrderNumber } from './identifiers.js';
import type { BusinessPolicy } from './policy.js';
import type { CommissionStatus, ServiceStatus } from './lifecycle.js';

/**
 * Reconciliation of the provider's commission statement (spec §8, ADR 0015). Pure rules only: the
 * API reads the file, matches orders and applies what these functions plan.
 */

/** The statement fields a column can hold. Only the amount is required. */
export const STATEMENT_FIELDS = [
  'account',
  'orderNumber',
  'name',
  'phone',
  'product',
  'amount',
  'memo',
] as const;
export type StatementField = (typeof STATEMENT_FIELDS)[number];

/** Where each field is in the sheet: a 0-based column index, or absent. */
export type StatementMapping = Partial<Record<StatementField, number>>;

/** Header words that suggest a field, lower case, for a sender seen for the first time. */
const FIELD_HINTS: Readonly<Record<StatementField, readonly string[]>> = {
  account: ['account', 'acct', 'ban', 'can'],
  orderNumber: ['order', 'work order', 'oasys'],
  name: ['customer', 'name', 'subscriber'],
  phone: ['phone', 'tn', 'telephone', 'contact'],
  product: ['product', 'service', 'description', 'plan'],
  amount: ['amount', 'commission', 'payment', 'paid', 'total', 'payout'],
  memo: ['memo', 'note', 'comment', 'reason', 'remark'],
};

/**
 * The row that holds the column names: the first of the first 20 rows with at least three filled
 * cells, most of them text. Statements often start with a title and a date above the table.
 */
export function findHeaderRow(rows: readonly (readonly string[])[]): number {
  for (const [index, row] of rows.slice(0, 20).entries()) {
    const filled = row.filter((cell) => cell.trim() !== '');
    const words = filled.filter((cell) => !/^[-$(),.\d\s]+$/.test(cell));
    if (filled.length >= 3 && words.length >= filled.length / 2) return index;
  }
  return 0;
}

/**
 * A first guess of the mapping from the column names. Each column is used once, and the longest
 * matching hint wins, so "Order Number" is the order number, not the amount of an order.
 */
export function suggestMapping(header: readonly string[]): StatementMapping {
  const mapping: StatementMapping = {};
  const used = new Set<number>();
  const scored = STATEMENT_FIELDS.flatMap((field) =>
    header.flatMap((cell, column) => {
      const name = cell.trim().toLowerCase();
      const hint = FIELD_HINTS[field]
        .filter((word) => new RegExp(`(^|[^a-z])${word}([^a-z]|$)`).test(name))
        .sort((a, b) => b.length - a.length)[0];
      return hint ? [{ field, column, score: hint.length }] : [];
    }),
  ).sort((a, b) => b.score - a.score);
  for (const { field, column } of scored) {
    if (mapping[field] !== undefined || used.has(column)) continue;
    mapping[field] = column;
    used.add(column);
  }
  return mapping;
}

/** The largest amount one statement line may hold: $10,000,000.00. A larger one is not read. */
export const MAX_STATEMENT_AMOUNT_CENTS = 1_000_000_000;

/**
 * An amount in cents from a statement cell: "1,234.56", "$75", "(12.00)" and "12.00-" are read,
 * the last two as negative. Null when the cell holds no amount; a blank cell is null, never zero.
 */
export function parseStatementAmount(input: string): number | null {
  const currency = /^(CAD|\$)+|(CAD|\$)+$/gi;
  let text = input.trim().replace(/\s+/g, '').replace(currency, '');
  if (text === '') return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1).replace(currency, '');
  }
  if (text.endsWith('-')) {
    negative = !negative;
    text = text.slice(0, -1);
  } else if (text.startsWith('-')) {
    negative = !negative;
    text = text.slice(1);
  }
  text = text.replace(currency, '');
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(text)) return null;
  const [whole = '0', fraction = ''] = text.replaceAll(',', '').split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (cents > MAX_STATEMENT_AMOUNT_CENTS) return null;
  return negative && cents !== 0 ? -cents : cents;
}

export type StatementIdentifier =
  { kind: 'account'; number: string } | { kind: 'order_number'; number: string } | null;

/** The length of a provider order number; Excel drops its leading zeros in a number cell. */
const ORDER_NUMBER_DIGITS = 13;

/**
 * An account or order number from a statement cell, written the way the CRM stores it. Statements
 * may drop the dashes of a wireline account ("09912345678") or add spaces. A number cell in the
 * order number column has lost the leading zeros of a 13-digit order number; they are put back.
 */
export function statementIdentifier(
  input: string,
  policy: BusinessPolicy,
  column: 'account' | 'orderNumber' = 'account',
): StatementIdentifier {
  const compact = input.trim().toUpperCase().replace(/[\s-]/g, '');
  if (compact === '') return null;
  // A wireline account Excel saved as a number is read as the account, in any column.
  if (column === 'orderNumber' && /^\d{10,12}$/.test(compact) && !/^0?99\d{8}$/.test(compact)) {
    const padded = compact.padStart(ORDER_NUMBER_DIGITS, '0');
    if (isOrderNumber(padded, policy)) return { kind: 'order_number', number: padded };
  }
  // A number cell in Excel drops the leading 0 of a wireline account: 99 and 8 digits.
  const wireline = /^0?99\d{8}$/.test(compact) ? compact.padStart(11, '0') : null;
  const value = wireline
    ? `${wireline.slice(0, 3)}-${wireline.slice(3, 7)}-${wireline.slice(7)}`
    : compact;
  if (isOrderNumber(value, policy)) return { kind: 'order_number', number: value };
  const identifier = classifyAccountNumber(value, policy);
  if (identifier.kind === 'account') return { kind: 'account', number: identifier.number };
  if (identifier.kind === 'order_number')
    return { kind: 'order_number', number: identifier.number };
  return null;
}

/**
 * A cell that labels a totals line: "Total", "Sub-total", "Grand total", "Totals:", "Total for
 * October". A name such as "Total Care Ltd" is not one.
 */
const TOTAL_LABEL = /^(grand\s*|sub\s*-?\s*)?totals?\s*(:.*|\s+for\b.*)?$/i;

/**
 * Whether a row sums up the lines above it rather than paying an order: it names no account, order
 * number or phone, and one of its cells is a totals label. Such a row is not read as a payment.
 */
export function isSummaryRow(cells: readonly string[], mapping: StatementMapping): boolean {
  const at = (column: number | undefined) => (column === undefined ? '' : (cells[column] ?? ''));
  // Statements often put the label in the first column, which may be the account column.
  const identifies = [mapping.account, mapping.orderNumber, mapping.phone].some((column) => {
    const value = at(column).trim();
    return value !== '' && !TOTAL_LABEL.test(value);
  });
  return !identifies && cells.some((value) => TOTAL_LABEL.test(value.trim()));
}

/** What the statement says about one order, from all its lines together. */
export type StatementOutcome = 'paid' | 'clawback' | 'cancelled' | 'zero_no_reason';

export interface StatementLine {
  amountCents: number;
  memo: string;
}

const mentions = (memo: string, keywords: readonly string[]): boolean => {
  const text = memo.toLowerCase();
  return keywords.some((keyword) => keyword.trim() !== '' && text.includes(keyword.toLowerCase()));
};

/**
 * The outcome for one order (spec §8.1 step 4): the sum of its lines decides; a sum of $0 reads
 * the memos, clawback words first. A $0 line that names neither is left for review, never taken
 * as paid or missing.
 */
export function statementOutcome(
  lines: readonly StatementLine[],
  policy: BusinessPolicy,
): StatementOutcome {
  const net = lines.reduce((sum, line) => sum + line.amountCents, 0);
  if (net > 0) return 'paid';
  if (net < 0) return 'clawback';
  const memos = lines.map((line) => line.memo);
  const { clawbackKeywords, cancelKeywords } = policy.reconciliation;
  if (memos.some((memo) => mentions(memo, clawbackKeywords))) return 'clawback';
  if (memos.some((memo) => mentions(memo, cancelKeywords))) return 'cancelled';
  return 'zero_no_reason';
}

export type PlanReason =
  /** The order is already where the statement puts it. */
  | 'no_change'
  /** The provider paid an order the CRM does not show as installed. */
  | 'not_installed'
  /** A clawback for an order the CRM never saw paid. */
  | 'never_paid'
  /** The provider cancelled the order: a person decides, as no rule voids commission here. */
  | 'cancelled_by_provider'
  /** $0 with no word the rules know. */
  | 'zero_no_reason'
  /** The commission status cannot reach the target by the allowed steps. */
  | 'not_allowed';

export type OrderPlan =
  | { kind: 'change'; to: CommissionStatus }
  | { kind: 'review'; reason: Exclude<PlanReason, 'no_change'> }
  | { kind: 'none'; reason: 'no_change' };

/**
 * What applying the statement would do to one matched order. Only "paid" and "clawed back" are
 * set by the file; anything else is listed for a person to decide.
 */
export function planForOrder(
  outcome: StatementOutcome,
  order: { serviceStatus: ServiceStatus; commissionStatus: CommissionStatus },
  canReach: (from: CommissionStatus, to: CommissionStatus) => boolean,
): OrderPlan {
  if (outcome === 'cancelled') return { kind: 'review', reason: 'cancelled_by_provider' };
  if (outcome === 'zero_no_reason') return { kind: 'review', reason: 'zero_no_reason' };
  const to: CommissionStatus = outcome === 'paid' ? 'paid' : 'clawed_back';
  if (order.commissionStatus === to) return { kind: 'none', reason: 'no_change' };
  if (to === 'paid' && !['installed', 'disconnected'].includes(order.serviceStatus)) {
    return { kind: 'review', reason: 'not_installed' };
  }
  if (to === 'clawed_back' && order.commissionStatus !== 'paid') {
    return { kind: 'review', reason: 'never_paid' };
  }
  if (!canReach(order.commissionStatus, to)) return { kind: 'review', reason: 'not_allowed' };
  return { kind: 'change', to };
}

/**
 * Whether a paid amount differs from the dealer commission the CRM expected by more than the
 * tolerance (spec §8.1 step 7). No expectation, no flag.
 */
export function hasVariance(
  paidCents: number,
  expectedCents: number | null,
  policy: BusinessPolicy,
): boolean {
  if (expectedCents === null || expectedCents === 0) return false;
  return Math.abs(paidCents - expectedCents) > policy.reconciliation.varianceToleranceCents;
}
