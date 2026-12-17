import type { CommissionStatus, ServiceStatus } from './lifecycle.js';
import type { BusinessPolicy } from './policy.js';
import { err, ok, type Result } from './result.js';

const CONSISTENT: Readonly<Record<ServiceStatus, readonly CommissionStatus[]>> = {
  draft: ['not_due'],
  booked: ['not_due'],
  scheduled: ['not_due'],
  installed: ['expected', 'paid', 'missing', 'disputed'],
  cancelled: ['void'],
  disconnected: ['expected', 'paid', 'missing', 'disputed', 'clawed_back'],
};

export interface OpeningCommission {
  commission: CommissionStatus;
  isRenewal: boolean;
  confirmed: boolean;
  /** The pair cannot be reached through normal transitions and needs an exception. */
  contradictsService: boolean;
}

const legacyKey = (value: string): string =>
  value
    .split(',')
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean)
    .sort()
    .join(', ');

/** Translates a spreadsheet payout value into an opening balance for an imported order. */
export function mapLegacyPayout(
  value: string,
  service: ServiceStatus,
  policy: BusinessPolicy,
): Result<OpeningCommission, 'blank' | 'unknown_value'> {
  const key = legacyKey(value);
  if (key === '') return err('blank');
  const entry = Object.entries(policy.legacyPayoutMap).find(([k]) => legacyKey(k) === key)?.[1];
  if (!entry) return err('unknown_value');
  const commission =
    service === 'cancelled' && entry.commission === 'missing'
      ? policy.cancelledMissingCommission
      : entry.commission;
  return ok({
    commission,
    isRenewal: entry.isRenewal,
    confirmed: entry.confirmed,
    contradictsService: !CONSISTENT[service].includes(commission),
  });
}
