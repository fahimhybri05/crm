import { daysBetween, type IsoDate } from './dates.js';
import type { CommissionStatus, ServiceStatus } from './lifecycle.js';
import { attributionNeedsReview, type Attribution } from './order-rules.js';
import type { BusinessPolicy } from './policy.js';

export interface OrderSnapshot {
  service: ServiceStatus;
  commission: CommissionStatus;
  saleDate: IsoDate;
  installDate: IsoDate | null;
  attribution: Attribution;
}

/** R7 (same account) is checked when saving, because it needs the account's other orders. */
export type RuleCode = 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R8';

export interface Finding {
  rule: RuleCode;
  severity: 'info' | 'warning' | 'error';
  /** Set when the rule also moves the commission status. */
  moveCommissionTo?: CommissionStatus;
}

interface Rule {
  code: RuleCode;
  severity: Finding['severity'];
  moveCommissionTo?: CommissionStatus;
  matches(order: OrderSnapshot, policy: BusinessPolicy, today: IsoDate): boolean;
}

/** To add a rule, add an entry here and its code to RuleCode. */
const RULES: readonly Rule[] = [
  {
    code: 'R1',
    severity: 'error',
    matches: (o) => o.service === 'installed' && ['void', 'not_due'].includes(o.commission),
  },
  {
    code: 'R2',
    severity: 'error',
    matches: (o) => o.service === 'cancelled' && o.commission === 'paid',
  },
  {
    code: 'R3',
    severity: 'warning',
    matches: (o) => o.service === 'installed' && o.commission === 'clawed_back',
  },
  {
    code: 'R4',
    severity: 'error',
    moveCommissionTo: 'missing',
    matches: (o, policy, today) =>
      o.commission === 'expected' &&
      o.installDate !== null &&
      daysBetween(o.installDate, today) > policy.missingAfterDays,
  },
  {
    code: 'R5',
    severity: 'warning',
    matches: (o, policy, today) =>
      ['booked', 'scheduled'].includes(o.service) &&
      daysBetween(o.saleDate, today) > policy.stalledInstallAfterDays,
  },
  {
    code: 'R6',
    severity: 'warning',
    matches: (o, _policy, today) =>
      o.service === 'scheduled' && o.installDate !== null && o.installDate < today,
  },
  {
    code: 'R8',
    severity: 'warning',
    matches: (o, policy) => attributionNeedsReview(o.attribution, policy),
  },
];

export const reconcile = (
  order: OrderSnapshot,
  policy: BusinessPolicy,
  today: IsoDate,
): Finding[] =>
  RULES.filter((rule) => rule.matches(order, policy, today)).map(
    ({ code, severity, moveCommissionTo }) => ({
      rule: code,
      severity,
      ...(moveCommissionTo && { moveCommissionTo }),
    }),
  );
