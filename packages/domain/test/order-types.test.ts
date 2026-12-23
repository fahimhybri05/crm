import { describe, expect, it } from 'vitest';
import {
  businessPolicySchema,
  checkSameAccount,
  defaultInstallDate,
  inferOrderType,
  INITIAL_POLICY,
  shiftDate,
} from '../src/index.js';

describe('defaultInstallDate', () => {
  it('adds the offset for the order type', () => {
    expect(defaultInstallDate('2026-12-30', 'residential', INITIAL_POLICY)).toBe('2027-01-02');
    expect(defaultInstallDate('2026-12-30', 'business', INITIAL_POLICY)).toBe('2027-01-06');
    expect(defaultInstallDate('2026-12-30', 'mobile', INITIAL_POLICY)).toBe('2026-12-30');
    expect(defaultInstallDate('2026-12-30', '5g', INITIAL_POLICY)).toBe('2026-12-30');
  });

  it('follows a changed policy', () => {
    const policy = { installOffsetDays: { residential: 10, business: 1, mobile: 2, '5g': 3 } };
    expect(defaultInstallDate('2026-02-27', 'residential', policy)).toBe('2026-03-09');
  });

  it('gives older policy versions the spec defaults', () => {
    const { installOffsetDays, ...older } = INITIAL_POLICY;
    expect(installOffsetDays.business).toBe(7);
    expect(businessPolicySchema.parse(older).installOffsetDays).toEqual({
      residential: 3,
      business: 7,
      mobile: 0,
      '5g': 0,
    });
  });

  it('shifts across months, years and leap days', () => {
    expect(shiftDate('2028-02-28', 1)).toBe('2028-02-29');
    expect(shiftDate('2027-01-01', -1)).toBe('2026-12-31');
  });
});

describe('inferOrderType', () => {
  it('reads business customers as business', () => {
    expect(inferOrderType({ customerType: 'business', productCategories: ['internet'] })).toBe(
      'business',
    );
  });

  it('reads 5G-only and business-product-only orders', () => {
    expect(inferOrderType({ customerType: 'person', productCategories: ['5g'] })).toBe('5g');
    expect(inferOrderType({ customerType: 'person', productCategories: ['mobile'] })).toBe(
      'mobile',
    );
    expect(inferOrderType({ customerType: 'person', productCategories: ['mobile', 'tv'] })).toBe(
      'residential',
    );
    expect(inferOrderType({ customerType: 'person', productCategories: ['business'] })).toBe(
      'business',
    );
  });

  it('reads anything else as residential', () => {
    expect(inferOrderType({ customerType: 'person', productCategories: ['5g', 'tv'] })).toBe(
      'residential',
    );
    expect(inferOrderType({ customerType: 'person', productCategories: [] })).toBe('residential');
  });
});

describe('checkSameAccount with an override', () => {
  const second = { existingOrders: 1, linkedToExisting: false };

  it('saves an unlinked second order with a reason, leaving R7 open', () => {
    expect(checkSameAccount(second, INITIAL_POLICY)).toBe('block');
    expect(checkSameAccount({ ...second, overridden: true }, INITIAL_POLICY)).toBe('warn');
  });

  it('never overrides a policy that blocks every second order', () => {
    const policy = { ...INITIAL_POLICY, sameAccountOrders: 'block' as const };
    expect(checkSameAccount({ ...second, overridden: true }, policy)).toBe('block');
  });
});
