import { MASK_CHAR, type IsoDate } from '@crm/domain';

export const toDate = (date: IsoDate): Date => new Date(`${date}T00:00:00Z`);
export const toIsoDate = (date: Date): IsoDate => date.toISOString().slice(0, 10);

/** Today's business date, which can differ from the UTC date. */
export const businessToday = (timeZone: string, now = new Date()): IsoDate =>
  new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(now);

/** The hour of the day, 0 to 23, in the business time zone. */
export const businessHour = (timeZone: string, now = new Date()): number =>
  Number(
    new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(now),
  ) % 24;

export const addDays = (date: IsoDate, days: number): IsoDate =>
  toIsoDate(new Date(toDate(date).getTime() + days * 86_400_000));

export const maskPhone = (phone: string | null): string | null =>
  phone && `${MASK_CHAR.repeat(3)} ${MASK_CHAR.repeat(3)} ${phone.slice(-4)}`;

export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const at = email.lastIndexOf('@');
  return `${email.slice(0, 1)}${MASK_CHAR.repeat(3)}${email.slice(at)}`;
}

export const customerName = (customer: {
  firstName: string | null;
  lastName: string | null;
  legalName: string | null;
}): string =>
  customer.legalName ?? [customer.firstName, customer.lastName].filter(Boolean).join(' ');

/** How far the time zone's clock is ahead of UTC at an instant, in milliseconds. */
function zoneOffsetMs(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value);
  const local = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second'),
  );
  return local - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant a business date starts: midnight in the business time zone. */
export function businessDayStart(date: IsoDate, timeZone: string): Date {
  const midnight = toDate(date).getTime();
  // A second pass corrects the guess when a daylight-saving change falls in between.
  const guess = midnight - zoneOffsetMs(new Date(midnight), timeZone);
  return new Date(midnight - zoneOffsetMs(new Date(guess), timeZone));
}

/** Cents as "1234.56" for CSV files, by whole-number division so no float rounding creeps in. */
export function formatCents(cents: number | bigint | null): string {
  if (cents === null) return '';
  const value = BigInt(cents);
  const sign = value < 0n ? '-' : '';
  const abs = value < 0n ? -value : value;
  return `${sign}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}
