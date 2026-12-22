import { isIsoMonth, type IsoMonth } from './agent-commission.js';

/** The largest ad spend one source can have in a month: $10,000,000.00. */
export const MAX_SPEND_CENTS = 1_000_000_000;

/** Column names an ad spend file may use, compared without case or spacing (spec §10.2). */
export const AD_SPEND_COLUMNS = {
  month: ['month', 'period', 'date', 'reporting month', 'reporting starts', 'day'],
  source: ['source', 'lead source', 'channel', 'platform'],
  amount: ['amount', 'spend', 'cost', 'amount spent', 'amount spent (cad)', 'spent'],
} as const;
export type AdSpendColumn = keyof typeof AD_SPEND_COLUMNS;

const squash = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Finds which header holds each column. Returns the header names, or the columns it could not
 * find. A file with two headers for one column is refused rather than guessed.
 */
export function mapAdSpendHeaders(
  headers: readonly string[],
): { ok: true; columns: Record<AdSpendColumn, string> } | { ok: false; missing: AdSpendColumn[] } {
  const columns: Partial<Record<AdSpendColumn, string>> = {};
  const missing: AdSpendColumn[] = [];
  for (const column of Object.keys(AD_SPEND_COLUMNS) as AdSpendColumn[]) {
    const aliases: readonly string[] = AD_SPEND_COLUMNS[column];
    const found = headers.filter((header) => aliases.includes(squash(header)));
    if (found.length === 1 && found[0] !== undefined) columns[column] = found[0];
    else missing.push(column);
  }
  return missing.length > 0
    ? { ok: false, missing }
    : { ok: true, columns: columns as Record<AdSpendColumn, string> };
}

/**
 * "1200", "1,200.50", "$1,200.5" or "CAD 1200" in cents, without passing through a float.
 * Negative amounts and more than two decimals are refused.
 */
export function parseSpendAmount(input: string): number | null {
  const match = /^(?:CAD\s*)?\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s*CAD)?$/i.exec(
    input.trim(),
  );
  if (!match?.[1]) return null;
  const whole = Number(match[1].replaceAll(',', ''));
  const cents = whole * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents <= MAX_SPEND_CENTS ? cents : null;
}

const MONTH_WORDS: Readonly<Record<string, number>> = Object.fromEntries(
  [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ]
    .flatMap((name, index): [string, number][] => [
      [name, index + 1],
      [name.slice(0, 3), index + 1],
    ])
    .concat([['sept', 9]]),
);

/** "2026-11", "2026-11-05", "Nov 2026", "November 2026" or "11/2026" as a month. */
export function parseSpendMonth(input: string): IsoMonth | null {
  const value = input.trim();
  const iso = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(value);
  if (iso) return checked(`${iso[1]}-${iso[2]}`);
  const slash = /^(\d{1,2})\/(\d{4})$/.exec(value);
  if (slash?.[1]) return checked(`${slash[2]}-${slash[1].padStart(2, '0')}`);
  const named = /^([a-z]+)\.?\s+(\d{4})$/i.exec(value);
  const number = named?.[1] ? MONTH_WORDS[named[1].toLowerCase()] : undefined;
  return number ? checked(`${named?.[2]}-${String(number).padStart(2, '0')}`) : null;
}

const checked = (month: string): IsoMonth | null => {
  if (!isIsoMonth(month)) return null;
  const number = Number(month.slice(5));
  return number >= 1 && number <= 12 ? month : null;
};

/**
 * Spend divided by a count, rounded half up to the cent. Null when there is nothing to divide by,
 * or no spend: $0 would read as free when the spend was only never entered.
 */
export function costPer(spendCents: number, count: number): number | null {
  if (count <= 0 || spendCents <= 0) return null;
  return Math.floor((2 * spendCents + count) / (2 * count));
}

/**
 * A Business rules entry: from this many team installs in a month, suggest this multiplier to
 * every agent who earns a payout, for one source or for every source.
 */
export interface MultiplierRule {
  fromInstalls: number;
  /** 10000 is ×1. */
  basisPoints: number;
  /** A lead source code, or null for every source. */
  sourceCode: string | null;
}

/**
 * The rules the team has reached this month: per source, only the highest threshold reached
 * counts, so crossing 300 does not also suggest the 250 rule.
 */
export function reachedRules(
  installCount: number,
  rules: readonly MultiplierRule[],
): MultiplierRule[] {
  const best = new Map<string | null, MultiplierRule>();
  for (const rule of rules) {
    if (rule.fromInstalls > installCount) continue;
    const current = best.get(rule.sourceCode);
    if (!current || rule.fromInstalls > current.fromInstalls) best.set(rule.sourceCode, rule);
  }
  return [...best.values()].sort(
    (a, b) =>
      (a.sourceCode ?? '').localeCompare(b.sourceCode ?? '') || a.fromInstalls - b.fromInstalls,
  );
}

export interface MultiplierSuggestion {
  rule: MultiplierRule;
  /** Agents who would get the multiplier (see `suggestMultipliers`). */
  agentIds: string[];
}

/**
 * What the banner offers: each reached rule with the agents it would raise. An agent is left out
 * when they already have a multiplier for the rule's source, or when the rule names one source
 * and the agent's every-source multiplier is already as high: a source multiplier replaces the
 * every-source one, so applying it would lower their pay. A rule with nobody left is not
 * offered. Never applies anything itself.
 */
export function suggestMultipliers(input: {
  installCount: number;
  rules: readonly MultiplierRule[];
  agentIds: readonly string[];
  existing: readonly { agentId: string; sourceCode: string | null; basisPoints: number }[];
}): MultiplierSuggestion[] {
  return reachedRules(input.installCount, input.rules).flatMap((rule) => {
    const agentIds = input.agentIds.filter((agentId) => {
      const own = input.existing.filter((item) => item.agentId === agentId);
      if (own.some((item) => item.sourceCode === rule.sourceCode)) return false;
      const everySource = own.find((item) => item.sourceCode === null);
      return !(
        rule.sourceCode !== null &&
        everySource &&
        everySource.basisPoints >= rule.basisPoints
      );
    });
    return agentIds.length > 0 ? [{ rule, agentIds }] : [];
  });
}
