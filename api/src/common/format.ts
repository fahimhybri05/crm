import type { IsoDate } from '@crm/domain';

export const toDate = (date: IsoDate): Date => new Date(`${date}T00:00:00Z`);
export const toIsoDate = (date: Date): IsoDate => date.toISOString().slice(0, 10);

/** Today's business date, which can differ from the UTC date. */
export const businessToday = (timeZone: string, now = new Date()): IsoDate =>
  new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(now);

export const addDays = (date: IsoDate, days: number): IsoDate =>
  toIsoDate(new Date(toDate(date).getTime() + days * 86_400_000));

export const maskPhone = (phone: string | null): string | null =>
  phone && `••• ••• ${phone.slice(-4)}`;

export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const at = email.lastIndexOf('@');
  return `${email.slice(0, 1)}•••${email.slice(at)}`;
}

export const customerName = (customer: {
  firstName: string | null;
  lastName: string | null;
  legalName: string | null;
}): string =>
  customer.legalName ?? [customer.firstName, customer.lastName].filter(Boolean).join(' ');
