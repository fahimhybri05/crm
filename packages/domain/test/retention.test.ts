import { describe, expect, it } from 'vitest';
import {
  businessPolicySchema,
  customerPurgeBlock,
  INITIAL_POLICY,
  monthsBefore,
  purgeConfirmMatches,
  RETENTION_DEFAULTS,
  retentionCutoffs,
} from '../src/index.js';

describe('retention', () => {
  it('counts months back and stays inside a shorter month', () => {
    expect(monthsBefore('2026-12-22', 84)).toBe('2019-12-22');
    expect(monthsBefore('2026-03-31', 1)).toBe('2026-02-28');
    expect(monthsBefore('2028-03-31', 1)).toBe('2028-02-29');
    expect(monthsBefore('2026-01-15', 1)).toBe('2025-12-15');
    expect(monthsBefore('2026-01-15', 13)).toBe('2024-12-15');
  });

  it('gives each kind its own cutoff from the rules', () => {
    expect(retentionCutoffs('2026-12-22', RETENTION_DEFAULTS)).toEqual({
      customers: '2019-12-22',
      leads: '2024-12-22',
      applicants: '2025-12-22',
      agreements: '2024-12-22',
      imports: '2019-12-22',
      statements: '2024-12-22',
    });
  });

  it('reads a version saved before statements had a period with the default', () => {
    const before: Partial<typeof RETENTION_DEFAULTS> = { ...RETENTION_DEFAULTS };
    delete before.statementMonths;
    const parsed = businessPolicySchema.parse({ ...INITIAL_POLICY, retention: before });
    expect(parsed.retention.statementMonths).toBe(24);
    const quick = { ...INITIAL_POLICY, retention: { ...RETENTION_DEFAULTS, statementMonths: 11 } };
    expect(businessPolicySchema.safeParse(quick).success).toBe(false);
  });

  it('starts switched off and refuses periods that are too short', () => {
    expect(INITIAL_POLICY.retention.enabled).toBe(false);
    const older: Partial<typeof INITIAL_POLICY> = { ...INITIAL_POLICY };
    delete older.retention;
    expect(businessPolicySchema.parse(older).retention).toEqual(RETENTION_DEFAULTS);
    const short = { ...INITIAL_POLICY, retention: { ...RETENTION_DEFAULTS, lookupLogDays: 6 } };
    expect(businessPolicySchema.safeParse(short).success).toBe(false);
    const quick = { ...INITIAL_POLICY, retention: { ...RETENTION_DEFAULTS, customerMonths: 11 } };
    expect(businessPolicySchema.safeParse(quick).success).toBe(false);
  });

  it('keeps a customer while an order runs, commission is unsettled or an exception is open', () => {
    const order = (
      serviceStatus: string,
      commissionStatus: string,
      deleted = false,
      hasOpenException = false,
    ) => ({ serviceStatus, commissionStatus, deleted, hasOpenException });
    expect(customerPurgeBlock([])).toBeNull();
    expect(
      customerPurgeBlock([order('cancelled', 'void'), order('disconnected', 'paid')]),
    ).toBeNull();
    expect(customerPurgeBlock([order('disconnected', 'clawed_back')])).toBeNull();
    expect(customerPurgeBlock([order('installed', 'paid')])).toBe('open_order');
    expect(customerPurgeBlock([order('draft', 'not_due')])).toBe('open_order');
    expect(customerPurgeBlock([order('disconnected', 'missing')])).toBe('unsettled_commission');
    expect(customerPurgeBlock([order('cancelled', 'disputed')])).toBe('unsettled_commission');
    // A deleted order no longer holds the customer back.
    expect(customerPurgeBlock([order('booked', 'not_due', true)])).toBeNull();
    // R2: cancelled but paid, still to be settled with the provider.
    expect(customerPurgeBlock([order('cancelled', 'paid', false, true)])).toBe('open_exception');
    expect(customerPurgeBlock([order('booked', 'not_due', true, true)])).toBe('open_exception');
  });

  it('confirms by name, ignoring case and spacing but never an empty name', () => {
    expect(purgeConfirmMatches('  jane   EXAMPLE ', 'Jane Example')).toBe(true);
    expect(purgeConfirmMatches('Jane', 'Jane Example')).toBe(false);
    expect(purgeConfirmMatches('', '')).toBe(false);
  });
});
