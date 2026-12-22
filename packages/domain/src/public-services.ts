import type { ServiceStatus } from './lifecycle.js';
import type { BusinessPolicy } from './policy.js';

/** Where an agent application stands in the applicant inbox. */
export const APPLICANT_STATUSES = [
  'new',
  'reviewing',
  'interview',
  'accepted',
  'declined',
] as const;
export type ApplicantStatus = (typeof APPLICANT_STATUSES)[number];

/** An application still waiting for an answer. */
export const isOpenApplicant = (status: ApplicantStatus): boolean =>
  status !== 'accepted' && status !== 'declined';

/**
 * What a customer sees for each stage on the public status page. Drafts are not shown at all:
 * they are not yet an order the customer has agreed to.
 */
export const PUBLIC_STAGE_LABELS: Readonly<Record<ServiceStatus, string | null>> = {
  draft: null,
  booked: 'Order received',
  scheduled: 'Installation booked',
  installed: 'Installed',
  cancelled: 'Cancelled',
  disconnected: 'Service ended',
};

/**
 * Reads an account number as a customer may type it, with spaces or dashes anywhere. Returns
 * it in the form the CRM stores, or null when it cannot be an account number.
 */
export function normalizeLookupAccount(input: string): string | null {
  const digits = input.replace(/[\s-]/g, '');
  if (/^099\d{8}$/.test(digits)) return `099-${digits.slice(3, 7)}-${digits.slice(7)}`;
  if (/^\d{9}$/.test(digits)) return digits;
  return null;
}

/** Recent lookups for one key: every attempt, and those that found an order. */
export interface LookupTally {
  attempts: number;
  found: number;
}

/**
 * True when recent failed lookups for the same account number, or from the same client
 * address, are over their limit. The tallies include the attempt being decided, which is
 * written before it is counted, so tries sent at the same moment count against each other.
 * Counting per account stops guessing a postal code from many addresses; it also means
 * someone typing a customer's number with wrong postal codes locks that customer out until
 * the window passes.
 */
export function isLookupLocked(
  tallies: { account: LookupTally; client: LookupTally },
  limits: BusinessPolicy['statusLookup'],
): boolean {
  const failures = (tally: LookupTally) => tally.attempts - tally.found;
  return (
    failures(tallies.account) > limits.failuresPerAccount ||
    failures(tallies.client) > limits.failuresPerClient
  );
}

/**
 * The key that counts tries from one client. An IPv6 host usually holds a whole /64, so the
 * first four groups stand for it; an IPv4 address stands for itself.
 */
export function lookupClientKey(ip: string): string {
  const address = ip.startsWith('::ffff:') && ip.includes('.') ? ip.slice(7) : ip;
  if (!address.includes(':')) return address;
  const [head = '', tail = ''] = address.toLowerCase().split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  const missing = 8 - headGroups.length - tailGroups.length;
  const groups = address.includes('::')
    ? [...headGroups, ...Array<string>(Math.max(missing, 0)).fill('0'), ...tailGroups]
    : headGroups;
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}
