import { describe, expect, it } from 'vitest';
import {
  checkLeadStatusChange,
  duplicateWindowStart,
  followUpOverdue,
  normalizeEmail,
  normalizePostalCode,
} from '../src/index.js';

describe('normalizePostalCode', () => {
  it.each([
    ['v6b 1a1', 'V6B 1A1'],
    ['V6B1A1', 'V6B 1A1'],
    [' m5v-3l9 ', 'M5V 3L9'],
  ])('writes %s as %s', (input, expected) => {
    expect(normalizePostalCode(input)).toEqual({ ok: true, value: expected });
  });

  it.each(['12345', 'D6B 1A1', 'V6B 1A', 'W1A 1AA', ''])('refuses %s', (input) => {
    expect(normalizePostalCode(input)).toEqual({ ok: false, error: 'invalid_postal_code' });
  });
});

describe('normalizeEmail', () => {
  it('trims and lowercases', () => {
    expect(normalizeEmail('  Sam.Tester+web@Example.COM ')).toBe('sam.tester+web@example.com');
  });
});

describe('duplicateWindowStart', () => {
  it('counts back the window', () => {
    const now = new Date('2026-12-22T18:30:00Z');
    expect(duplicateWindowStart(now, 30)?.toISOString()).toBe('2026-11-22T18:30:00.000Z');
  });

  it('turns detection off at 0 days', () => {
    expect(duplicateWindowStart(new Date(), 0)).toBeNull();
  });
});

describe('checkLeadStatusChange', () => {
  it('allows moves between open and closed stages', () => {
    expect(checkLeadStatusChange('new', 'working').ok).toBe(true);
    expect(checkLeadStatusChange('closed', 'working').ok).toBe(true);
  });

  it('converts only through an order', () => {
    expect(checkLeadStatusChange('working', 'converted')).toEqual({
      ok: false,
      error: 'convert_with_order',
    });
  });

  it('keeps a converted lead final', () => {
    expect(checkLeadStatusChange('converted', 'closed')).toEqual({
      ok: false,
      error: 'lead_converted',
    });
  });
});

describe('followUpOverdue', () => {
  it('is overdue only before today', () => {
    expect(followUpOverdue('2026-12-21', '2026-12-22')).toBe(true);
    expect(followUpOverdue('2026-12-22', '2026-12-22')).toBe(false);
    expect(followUpOverdue(null, '2026-12-22')).toBe(false);
  });
});
