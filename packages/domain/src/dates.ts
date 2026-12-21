import { err, ok, type Result } from './result.js';

/** A business date with no time or zone, formatted YYYY-MM-DD. */
export type IsoDate = string;

const MONTHS = [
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
];
const MS_PER_DAY = 86_400_000;

const toUtc = (date: IsoDate): number => Date.parse(`${date}T00:00:00Z`);

function isRealDate(date: IsoDate): boolean {
  const ms = toUtc(date);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === date;
}

export interface ParsedDate {
  date: IsoDate;
  /** True when a time or zone was removed; the caller must log it. */
  timeStripped: boolean;
}

/** Accepts "2026-09-04" and "September 4, 2026", each with an optional trailing time. */
export function parseBusinessDate(input: string): Result<ParsedDate, 'invalid_date'> {
  const text = input.trim();
  const iso = /^(\d{4}-\d{2}-\d{2})(?:[T ]\s*(\d{1,2}:\d{2}.*))?$/.exec(text);
  if (iso?.[1]) {
    return isRealDate(iso[1])
      ? ok({ date: iso[1], timeStripped: iso[2] !== undefined })
      : err('invalid_date');
  }
  const long = /^([A-Za-z]+) (\d{1,2}), (\d{4})(\s+\d{1,2}:\d{2}.*)?$/.exec(text);
  if (!long?.[1] || !long[2] || !long[3]) return err('invalid_date');
  const month = MONTHS.indexOf(long[1].toLowerCase()) + 1;
  if (month === 0) return err('invalid_date');
  const date = `${long[3]}-${String(month).padStart(2, '0')}-${long[2].padStart(2, '0')}`;
  return isRealDate(date) ? ok({ date, timeStripped: long[4] !== undefined }) : err('invalid_date');
}

export const daysBetween = (from: IsoDate, to: IsoDate): number =>
  Math.round((toUtc(to) - toUtc(from)) / MS_PER_DAY);

/** The business date a number of days after another (or before, when negative). */
export const shiftDate = (date: IsoDate, days: number): IsoDate =>
  new Date(toUtc(date) + days * MS_PER_DAY).toISOString().slice(0, 10);
