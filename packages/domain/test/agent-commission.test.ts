import { describe, expect, it } from 'vitest';
import {
  addMonths,
  businessPolicySchema,
  DEFAULT_ROLES,
  earnedForOrder,
  INITIAL_POLICY,
  isIsoMonth,
  monthlyStatement,
  monthsBetween,
  monthStart,
  pickRate,
  type AgentRateRow,
} from '../src/index.js';

const rate = (
  id: string,
  agentId: string | null,
  productId: string,
  amountCents: bigint,
  effectiveFrom: string,
): AgentRateRow => ({ id, agentId, productId, amountCents, effectiveFrom });

const rates = [
  rate('d1', null, 'fibre', 4000n, '2026-01-01'),
  rate('d2', null, 'fibre', 4500n, '2026-10-01'),
  rate('a1', 'saiful', 'fibre', 6000n, '2026-09-15'),
  rate('d3', null, 'tv', 1000n, '2026-01-01'),
];

describe('months', () => {
  it('steps across years', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
    expect(monthsBetween('2026-11', '2027-02')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(monthStart('2026-09-17')).toBe('2026-09-01');
  });
  it('accepts only real months', () => {
    expect(isIsoMonth('2026-09')).toBe(true);
    expect(isIsoMonth('2026-13')).toBe(false);
    expect(isIsoMonth('2026-9')).toBe(false);
  });
});

describe('agent rates', () => {
  it("uses the agent's own rate in force on the date", () => {
    expect(pickRate(rates, 'saiful', 'fibre', '2026-09-20')?.id).toBe('a1');
  });
  it('falls back to the default rate card', () => {
    expect(pickRate(rates, 'saiful', 'fibre', '2026-09-01')?.id).toBe('d1');
    expect(pickRate(rates, 'abed', 'fibre', '2026-09-20')?.id).toBe('d1');
    expect(pickRate(rates, 'abed', 'fibre', '2026-10-01')?.id).toBe('d2');
    expect(pickRate(rates, 'saiful', 'tv', '2026-10-01')?.id).toBe('d3');
  });
  it('finds nothing before the first rate or for an unknown product', () => {
    expect(pickRate(rates, 'abed', 'fibre', '2025-12-31')).toBeNull();
    expect(pickRate(rates, 'abed', 'phone', '2026-10-01')).toBeNull();
  });
});

describe('earned amount', () => {
  it('multiplies each rate by the quantity', () => {
    const result = earnedForOrder(rates, 'saiful', '2026-09-20', [
      { productId: 'fibre', quantity: 1 },
      { productId: 'tv', quantity: 2 },
    ]);
    expect(result).toEqual({
      ok: true,
      amountCents: 8000n,
      lines: [
        { productId: 'fibre', quantity: 1, rateId: 'a1', rateCents: '6000', amountCents: '6000' },
        { productId: 'tv', quantity: 2, rateId: 'd3', rateCents: '1000', amountCents: '2000' },
      ],
    });
  });
  it('earns nothing while a product has no rate', () => {
    const result = earnedForOrder(rates, 'saiful', '2026-09-20', [
      { productId: 'fibre', quantity: 1 },
      { productId: 'phone', quantity: 1 },
    ]);
    expect(result).toEqual({ ok: false, missingProductIds: ['phone'] });
  });
});

describe('monthly statement', () => {
  it('carries the balance forward and shows deductions as positive amounts', () => {
    const rows = monthlyStatement(
      1000n,
      ['2026-09', '2026-10', '2026-11'],
      [
        { period: '2026-09-01', kind: 'earned', amountCents: 10000n },
        { period: '2026-09-01', kind: 'payment', amountCents: -5000n },
        { period: '2026-10-01', kind: 'clawback', amountCents: -4000n },
        { period: '2026-10-01', kind: 'adjustment', amountCents: 500n },
        { period: '2026-11-01', kind: 'payment', amountCents: -10000n },
      ],
    );
    expect(rows).toEqual([
      {
        month: '2026-09',
        openingCents: 1000n,
        earnedCents: 10000n,
        clawbackCents: 0n,
        adjustmentCents: 0n,
        paidCents: 5000n,
        closingCents: 6000n,
      },
      {
        month: '2026-10',
        openingCents: 6000n,
        earnedCents: 0n,
        clawbackCents: 4000n,
        adjustmentCents: 500n,
        paidCents: 0n,
        closingCents: 2500n,
      },
      {
        month: '2026-11',
        openingCents: 2500n,
        earnedCents: 0n,
        clawbackCents: 0n,
        adjustmentCents: 0n,
        paidCents: 10000n,
        closingCents: -7500n,
      },
    ]);
  });
});

describe('agent pay settings', () => {
  it('gives policy versions saved before agent pay the default', () => {
    const { agentCommission, ...older } = INITIAL_POLICY;
    expect(businessPolicySchema.parse(older).agentCommission).toEqual(agentCommission);
  });
  it('lets only the owner set rates', () => {
    const roles = Object.fromEntries(DEFAULT_ROLES.map((r) => [r.code, r.permissions]));
    expect(roles.super_admin).toContain('commission.rates');
    expect(roles.admin).not.toContain('commission.rates');
    expect(roles.admin).toContain('commission.pay');
    expect(roles.finance).toContain('commission.pay');
    expect(roles.data_entry).not.toContain('commission.pay');
  });
});
