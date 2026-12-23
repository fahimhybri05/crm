import type { IsoDate } from './dates.js';

/**
 * How long personal data is kept (spec G14, ADR 0013). A purge anonymizes: it blanks the personal
 * fields and keeps the row, so orders, money and history never change.
 */
export const RETENTION_KINDS = [
  'customers',
  'leads',
  'applicants',
  'agreements',
  'imports',
  'statements',
] as const;
export type RetentionKind = (typeof RETENTION_KINDS)[number];

/** Records a Super Admin can purge one at a time, on a privacy request. */
export const PURGE_REQUEST_KINDS = ['customer', 'lead', 'applicant'] as const;
export type PurgeRequestKind = (typeof PURGE_REQUEST_KINDS)[number];

export interface RetentionPolicy {
  /** Whether the scheduled purge may run. Requests and the lookup log clean-up do not need it. */
  enabled: boolean;
  /** After the customer's last order ended, with nothing open. */
  customerMonths: number;
  /** After the last change of a lead that never became an order. */
  leadMonths: number;
  /** After the last change of an application that was not accepted. */
  applicantMonths: number;
  /** After an agreement PDF was uploaded. */
  agreementMonths: number;
  /** After an order file was imported: the file and its raw rows. */
  importMonths: number;
  /** After a commission statement was uploaded: the file and its rows' cells. */
  statementMonths: number;
  /** Status lookup log rows (hashes only) older than this are removed every day. */
  lookupLogDays: number;
}

export const RETENTION_DEFAULTS: RetentionPolicy = {
  enabled: false,
  customerMonths: 84,
  leadMonths: 24,
  applicantMonths: 12,
  agreementMonths: 24,
  importMonths: 84,
  statementMonths: 24,
  lookupLogDays: 30,
};

/**
 * The fewest days a lookup log row is kept. The database refuses to delete a younger row, so a
 * lockout window can never be cut short by a mistaken rule.
 */
export const LOOKUP_LOG_MIN_DAYS = 7;

/** The service stages after which an order is over. */
export const ENDED_SERVICE_STAGES = ['cancelled', 'disconnected'] as const;
/** Commission states with nothing more to collect or pay back. */
export const SETTLED_COMMISSION_STATES = ['paid', 'void', 'clawed_back'] as const;

/** The same date some months earlier, kept within the month (31 March less one month is 28 or 29 February). */
export function monthsBefore(date: IsoDate, months: number): IsoDate {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const index = year * 12 + (month - 1) - months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = index - targetYear * 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth + 1).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}

/** Records whose last change is before these dates are due, kind by kind. */
export function retentionCutoffs(
  today: IsoDate,
  policy: RetentionPolicy,
): Record<RetentionKind, IsoDate> {
  return {
    customers: monthsBefore(today, policy.customerMonths),
    leads: monthsBefore(today, policy.leadMonths),
    applicants: monthsBefore(today, policy.applicantMonths),
    agreements: monthsBefore(today, policy.agreementMonths),
    imports: monthsBefore(today, policy.importMonths),
    statements: monthsBefore(today, policy.statementMonths),
  };
}

export interface OrderForPurge {
  serviceStatus: string;
  commissionStatus: string;
  deleted: boolean;
  /** An exception still open or in progress on the order, such as R2 (paid after a cancel). */
  hasOpenException: boolean;
}

/**
 * Why a customer's personal data must stay, or null when it may go. An order still running,
 * commission still owed either way, or an exception still being settled needs the customer to be
 * identifiable. A deleted order counts only for its open exceptions.
 */
export function customerPurgeBlock(
  orders: readonly OrderForPurge[],
): 'open_order' | 'unsettled_commission' | 'open_exception' | null {
  const live = orders.filter((order) => !order.deleted);
  if (
    live.some((order) => !(ENDED_SERVICE_STAGES as readonly string[]).includes(order.serviceStatus))
  ) {
    return 'open_order';
  }
  if (
    live.some(
      (order) => !(SETTLED_COMMISSION_STATES as readonly string[]).includes(order.commissionStatus),
    )
  ) {
    return 'unsettled_commission';
  }
  if (orders.some((order) => order.hasOpenException)) return 'open_exception';
  return null;
}

const comparable = (text: string): string =>
  text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

/** Whether the name typed to confirm a purge is the record's name. Case and spacing do not count. */
export const purgeConfirmMatches = (typed: string, name: string): boolean =>
  comparable(name) !== '' && comparable(typed) === comparable(name);
