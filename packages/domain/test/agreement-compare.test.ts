import { describe, expect, it } from 'vitest';
import { addressText, compareReading, parseUnknown, type AgreementFields } from '../src/index.js';

const found = <T>(value: T) => ({ value, confidence: 'high' as const, source: 'pdf' as const });

const reading = (change: Partial<AgreementFields> = {}): AgreementFields => ({
  ...parseUnknown(''),
  customerName: found('Example, Jordan'),
  accountNumber: found('099-1234-5678'),
  phone: found('+14165550100'),
  email: found('jordan@example.test'),
  serviceAddress: found({
    street: '1 Test Street',
    city: 'Toronto',
    province: 'ON',
    postalCode: 'M5V 1A1',
  }),
  saleDate: found('2026-11-02'),
  ...change,
});

const saved = {
  customerName: 'Jordan Example',
  accountNumber: '099-1234-5678',
  orderNumber: null,
  phone: '+1 416 555 0100',
  email: 'Jordan@Example.test',
  address: { street: '1 test street', city: 'Toronto', province: 'ON', postalCode: 'M5V 1A1' },
  saleDate: '2026-11-02',
};

describe('compareReading', () => {
  it('finds no difference when only spelling, order of names or spacing differ', () => {
    expect(compareReading(reading(), saved)).toEqual([]);
  });

  it('lists each field that disagrees, with both values', () => {
    const differences = compareReading(
      reading({ accountNumber: found('099-9999-0000'), saleDate: found('2026-11-03') }),
      saved,
    );
    expect(differences).toEqual([
      { field: 'accountNumber', read: '099-9999-0000', saved: '099-1234-5678' },
      { field: 'saleDate', read: '2026-11-03', saved: '2026-11-02' },
    ]);
  });

  it('never counts a field the reading did not find', () => {
    expect(compareReading(reading({ phone: null, email: null }), saved)).toEqual([]);
  });

  it('reports a value read where the order holds none', () => {
    expect(compareReading(reading({ orderNumber: found('K3612345') }), saved)).toEqual([
      { field: 'orderNumber', read: 'K3612345', saved: null },
    ]);
  });

  it('compares phone numbers on their last ten digits', () => {
    expect(compareReading(reading({ phone: found('416-555-0199') }), saved)).toEqual([
      { field: 'phone', read: '416-555-0199', saved: '+1 416 555 0100' },
    ]);
  });
});

describe('addressText', () => {
  it('joins the parts it has and is null without any', () => {
    expect(addressText({ street: null, city: 'Ottawa', province: 'ON', postalCode: null })).toBe(
      'Ottawa, ON',
    );
    expect(addressText({ street: null, city: null, province: null, postalCode: null })).toBeNull();
    expect(addressText(null)).toBeNull();
  });
});
