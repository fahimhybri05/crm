import { describe, expect, it } from 'vitest';
import {
  businessPolicySchema,
  COMMISSION_TRANSITIONS,
  findHeaderRow,
  hasVariance,
  INITIAL_POLICY,
  parseStatementAmount,
  planForOrder,
  statementIdentifier,
  isSummaryRow,
  statementOutcome,
  suggestMapping,
  transitionPath,
  type CommissionStatus,
} from '../src/index.js';

const policy = { ...INITIAL_POLICY, businessNumberMeaning: 'order_number' as const };
const canReach = (from: CommissionStatus, to: CommissionStatus) =>
  transitionPath(COMMISSION_TRANSITIONS, from, to) !== null;

describe('statement layout', () => {
  it('finds the header below a title block', () => {
    const rows = [
      ['Inspire Wireless', '', ''],
      ['Statement for November 2026', '', ''],
      ['', '', ''],
      ['Account #', 'Customer', 'Product', 'Commission', 'Memo'],
      ['099-1234-5678', 'Pat Example', '1.5 Gig', '$75.00', ''],
    ];
    expect(findHeaderRow(rows)).toBe(3);
  });

  it('guesses each field once, the closest name first', () => {
    expect(
      suggestMapping(['Order Number', 'Account', 'Subscriber name', 'TN', 'Commission', 'Memo']),
    ).toEqual({ orderNumber: 0, account: 1, name: 2, phone: 3, amount: 4, memo: 5 });
  });

  it('matches whole words only', () => {
    expect(suggestMapping(['Cancel reason', 'Urban area', 'Attn', 'Paid'])).toEqual({
      memo: 0,
      amount: 3,
    });
  });
});

describe('statement amounts', () => {
  it.each([
    ['75', 7500],
    ['$1,234.56', 123456],
    ['(12.50)', -1250],
    ['12.50-', -1250],
    ['-$40', -4000],
    ['CAD 10.5', 1050],
    ['0.00', 0],
    ['$-12', -1200],
    ['12.00 CAD', 1200],
    ['10,000,000.00', 1_000_000_000],
  ])('reads %s', (input, cents) => {
    expect(parseStatementAmount(input)).toBe(cents);
  });

  it.each(['', 'n/a', '12.345', '1,23.00', 'ten', '$', '10,000,000.01', '99999999999999999999'])(
    'refuses %j',
    (input) => {
      expect(parseStatementAmount(input)).toBeNull();
    },
  );
});

describe('statement identifiers', () => {
  it('writes accounts and order numbers the way the CRM stores them', () => {
    expect(statementIdentifier('09912345678', policy)).toEqual({
      kind: 'account',
      number: '099-1234-5678',
    });
    expect(statementIdentifier(' 123456789 ', policy)).toEqual({
      kind: 'account',
      number: '123456789',
    });
    expect(statementIdentifier('0001234567890', policy)).toEqual({
      kind: 'order_number',
      number: '0001234567890',
    });
    expect(statementIdentifier('k1234567', policy)).toEqual({
      kind: 'order_number',
      number: 'K1234567',
    });
    // An Excel number cell drops the leading 0.
    expect(statementIdentifier('9912345678', policy)).toEqual({
      kind: 'account',
      number: '099-1234-5678',
    });
    expect(statementIdentifier('4165550100', policy)).toBeNull();
    expect(statementIdentifier('', policy)).toBeNull();
  });

  it('puts back the leading zeros of an order number only in the order number column', () => {
    expect(statementIdentifier('1234567890', policy, 'orderNumber')).toEqual({
      kind: 'order_number',
      number: '0001234567890',
    });
    expect(statementIdentifier('123456789012', policy, 'orderNumber')).toEqual({
      kind: 'order_number',
      number: '0123456789012',
    });
    expect(statementIdentifier('1234567890', policy)).toBeNull();
    // A 9-digit account stays an account, whichever column it is in.
    expect(statementIdentifier('123456789', policy, 'orderNumber')).toEqual({
      kind: 'account',
      number: '123456789',
    });
    // So does a wireline account Excel saved as a number.
    expect(statementIdentifier('9912345678', policy, 'orderNumber')).toEqual({
      kind: 'account',
      number: '099-1234-5678',
    });
    expect(statementIdentifier('K1234567', policy, 'orderNumber')).toEqual({
      kind: 'order_number',
      number: 'K1234567',
    });
  });
});

describe('summary rows', () => {
  const mapping = { account: 0, name: 1, phone: 2, amount: 3 };

  it.each([
    ['Total', ['', 'Total', '', '175.50']],
    ['Grand total', ['Grand Total', '', '', '175.50']],
    ['Sub-total', ['', 'Sub-total:', '', '80.00']],
    ['Totals:', ['Totals:', '', '', '1,000.00']],
    ['Total for October', ['', 'Total for October', '', '1,000.00']],
  ])('reads %s as a summary', (_, cells) => {
    expect(isSummaryRow(cells, mapping)).toBe(true);
  });

  it('keeps a line that names an account, or whose cells are no totals label', () => {
    expect(isSummaryRow(['099-1234-5678', 'Total Care Ltd', '', '50.00'], mapping)).toBe(false);
    expect(isSummaryRow(['', 'Totally Fine Inc', '', '50.00'], mapping)).toBe(false);
    expect(isSummaryRow(['', 'Total Care Ltd', '', '50.00'], mapping)).toBe(false);
    expect(isSummaryRow(['', 'Pat Example', '', '50.00'], mapping)).toBe(false);
    expect(isSummaryRow(['', 'Total', '416-555-0100', '50.00'], mapping)).toBe(false);
  });
});

describe('statement outcome', () => {
  const line = (amountCents: number, memo = '') => ({ amountCents, memo });

  it('reads the sum of an order’s lines', () => {
    expect(statementOutcome([line(5000), line(2500)], policy)).toBe('paid');
    expect(statementOutcome([line(5000), line(-7500)], policy)).toBe('clawback');
    expect(statementOutcome([line(5000), line(-5000)], policy)).toBe('zero_no_reason');
  });

  it('reads the memo of a $0 line, clawback words first', () => {
    expect(statementOutcome([line(0, 'Customer CANCELLED')], policy)).toBe('cancelled');
    expect(statementOutcome([line(0, 'Disconnect - chargeback')], policy)).toBe('clawback');
    expect(statementOutcome([line(0, 'cancel then disconnect')], policy)).toBe('clawback');
    expect(statementOutcome([line(0, 'see next month')], policy)).toBe('zero_no_reason');
  });

  it('takes its words from the business rules', () => {
    const custom = {
      ...policy,
      reconciliation: { ...policy.reconciliation, cancelKeywords: ['annul'] },
    };
    expect(statementOutcome([line(0, 'Annulé')], custom)).toBe('cancelled');
    expect(statementOutcome([line(0, 'cancel')], custom)).toBe('zero_no_reason');
  });

  it('reads business rules saved before reconciliation existed', () => {
    const { reconciliation, ...older } = INITIAL_POLICY;
    expect(reconciliation.varianceToleranceCents).toBe(500);
    expect(businessPolicySchema.parse(older).reconciliation).toEqual(INITIAL_POLICY.reconciliation);
  });
});

describe('statement plan', () => {
  const installed = (commissionStatus: CommissionStatus) => ({
    serviceStatus: 'installed' as const,
    commissionStatus,
  });

  it('sets paid and clawed back by the allowed steps', () => {
    expect(planForOrder('paid', installed('expected'), canReach)).toEqual({
      kind: 'change',
      to: 'paid',
    });
    expect(planForOrder('paid', installed('missing'), canReach)).toEqual({
      kind: 'change',
      to: 'paid',
    });
    expect(planForOrder('clawback', installed('paid'), canReach)).toEqual({
      kind: 'change',
      to: 'clawed_back',
    });
    expect(planForOrder('paid', installed('paid'), canReach)).toEqual({
      kind: 'none',
      reason: 'no_change',
    });
  });

  it('leaves to a person what the file cannot decide', () => {
    expect(planForOrder('cancelled', installed('expected'), canReach)).toMatchObject({
      reason: 'cancelled_by_provider',
    });
    expect(planForOrder('zero_no_reason', installed('expected'), canReach)).toMatchObject({
      reason: 'zero_no_reason',
    });
    expect(planForOrder('clawback', installed('expected'), canReach)).toMatchObject({
      reason: 'never_paid',
    });
    expect(
      planForOrder('paid', { serviceStatus: 'booked', commissionStatus: 'not_due' }, canReach),
    ).toMatchObject({ reason: 'not_installed' });
    expect(planForOrder('paid', installed('clawed_back'), canReach)).toMatchObject({
      reason: 'not_allowed',
    });
  });
});

describe('amount variance', () => {
  it('flags a difference beyond the tolerance only', () => {
    expect(hasVariance(7500, 7000, policy)).toBe(false);
    expect(hasVariance(7500, 6999, policy)).toBe(true);
    expect(hasVariance(7500, null, policy)).toBe(false);
    expect(hasVariance(7500, 0, policy)).toBe(false);
  });
});
