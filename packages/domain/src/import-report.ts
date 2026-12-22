import type { RowFacts, UnresolvedValue } from './import-row.js';

/** Rows of the file per sale month and status as written. */
export interface MonthStatusCount {
  /** YYYY-MM, or null for rows without a usable sale date. */
  month: string | null;
  /** The status as written, in lower case; blank when the cell was empty. */
  status: string;
  rows: number;
}

export interface UnresolvedCount extends UnresolvedValue {
  rows: number;
}

/** The dry-run report of an import (spec §14.1 step 4). */
export interface ImportReport {
  months: MonthStatusCount[];
  /** Rows per sale month and the commission status their payout maps to. */
  payouts: MonthStatusCount[];
  unresolved: UnresolvedCount[];
  /** Rows that share an account or order number with another row of the same file. */
  duplicateRows: number;
}

export interface CountComparison {
  month: string | null;
  status: string;
  source: number;
  imported: number;
  matches: boolean;
}

/** At most this many unresolved values are listed; the counts still cover every row. */
export const MAX_UNRESOLVED_LISTED = 100;

const countKey = (month: string | null, status: string) => `${month ?? ''}|${status}`;

const byMonthThenStatus = (
  a: { month: string | null; status: string },
  b: { month: string | null; status: string },
) => (a.month ?? '9999').localeCompare(b.month ?? '9999') || a.status.localeCompare(b.status);

/** Builds the report one row at a time, so a large file never has to sit in memory as rows. */
export function createImportReport() {
  const months = new Map<string, MonthStatusCount>();
  const payouts = new Map<string, MonthStatusCount>();
  const count = (into: Map<string, MonthStatusCount>, month: string | null, status: string) => {
    const key = countKey(month, status);
    const entry = into.get(key) ?? { month, status, rows: 0 };
    entry.rows += 1;
    into.set(key, entry);
  };
  const unresolved = new Map<string, UnresolvedCount>();
  const identifierRows = new Map<string, number>();
  const rowIdentifiers: string[][] = [];

  return {
    add(facts: RowFacts): void {
      count(months, facts.month, facts.status);
      count(payouts, facts.month, facts.payout);
      // A value listed twice in one cell still counts the row once.
      const seen = new Set<string>();
      for (const { field, value } of facts.unresolved) {
        const valueKey = `${field}|${value.toUpperCase()}`;
        if (seen.has(valueKey)) continue;
        seen.add(valueKey);
        const entry = unresolved.get(valueKey) ?? { field, value, rows: 0 };
        entry.rows += 1;
        unresolved.set(valueKey, entry);
      }
      const identifiers = [...new Set(facts.identifiers)];
      for (const identifier of identifiers)
        identifierRows.set(identifier, (identifierRows.get(identifier) ?? 0) + 1);
      rowIdentifiers.push(identifiers);
    },
    result(): ImportReport {
      return {
        months: [...months.values()].sort(byMonthThenStatus),
        payouts: [...payouts.values()].sort(byMonthThenStatus),
        unresolved: [...unresolved.values()]
          .sort(
            (a, b) =>
              a.field.localeCompare(b.field) || b.rows - a.rows || a.value.localeCompare(b.value),
          )
          .slice(0, MAX_UNRESOLVED_LISTED),
        duplicateRows: rowIdentifiers.filter((ids) =>
          ids.some((id) => (identifierRows.get(id) ?? 0) > 1),
        ).length,
      };
    },
  };
}

/**
 * Sets the file's counts beside the counts of what was saved, per month and status, so a
 * migration can be signed off only when every pair matches (spec AT-22).
 */
export function compareCounts(
  source: readonly MonthStatusCount[],
  imported: readonly MonthStatusCount[],
): CountComparison[] {
  const rows = new Map<string, CountComparison>();
  const entry = (month: string | null, status: string) => {
    const key = countKey(month, status);
    const found = rows.get(key) ?? { month, status, source: 0, imported: 0, matches: true };
    rows.set(key, found);
    return found;
  };
  for (const count of source) entry(count.month, count.status).source += count.rows;
  for (const count of imported) entry(count.month, count.status).imported += count.rows;
  return [...rows.values()]
    .map((row) => ({ ...row, matches: row.source === row.imported }))
    .sort(byMonthThenStatus);
}

/**
 * The code a placeholder agent gets for a name found in a file: letters and digits in upper case,
 * other characters as one underscore. Null when nothing usable is left.
 */
export function placeholderAgentCode(value: string): string | null {
  const code = value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50);
  return code === '' ? null : code;
}
