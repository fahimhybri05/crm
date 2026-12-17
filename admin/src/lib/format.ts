const dateFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeZone: 'UTC' });
const timeFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short' });
const moneyFormat = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
const percentFormat = new Intl.NumberFormat('en-CA', { style: 'percent' });
const numberFormat = new Intl.NumberFormat('en-CA');

/** A business date has no time zone, so it is shown exactly as stored. */
export const formatDate = (date: string | null): string =>
  date ? dateFormat.format(new Date(`${date}T00:00:00Z`)) : '—';
/** A moment in time, in the reader's own time zone. */
export const formatTime = (time: string | null): string =>
  time ? timeFormat.format(new Date(time)) : '—';
export const formatMoney = (cents: number | null): string =>
  cents === null ? 'Amount unknown' : moneyFormat.format(cents / 100);
export const formatRate = (rate: number | null): string =>
  rate === null ? '—' : percentFormat.format(rate);
export const formatNumber = (value: number): string => numberFormat.format(value);
export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${formatNumber(count)} ${count === 1 ? one : many}`;

/** "in_progress" and "inProgress" become "In progress". */
export const humanize = (value: string): string => {
  const words = value
    .replace(/[_.]/g, ' ')
    .replace(/([a-z])([A-Z])/g, (_, end: string, start: string) => `${end} ${start.toLowerCase()}`);
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Reads "120", "120.5" or "$1,200.50" as whole cents without using fractions. */
export function parseCents(input: string): number | null {
  const match = /^\$?(\d{1,3}(?:,?\d{3})*|\d+)(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match?.[1]) return null;
  return Number(match[1].replaceAll(',', '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

export const shiftDate = (date: string, days: number): string => {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};
