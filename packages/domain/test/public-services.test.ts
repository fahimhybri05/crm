import { describe, expect, it } from 'vitest';
import {
  INITIAL_POLICY,
  isLookupLocked,
  isOpenApplicant,
  lookupClientKey,
  normalizeLookupAccount,
  PUBLIC_STAGE_LABELS,
} from '../src/index.js';

describe('status lookup', () => {
  it('reads account numbers typed with or without separators', () => {
    expect(normalizeLookupAccount('099-1234-5678')).toBe('099-1234-5678');
    expect(normalizeLookupAccount(' 099 1234 5678 ')).toBe('099-1234-5678');
    expect(normalizeLookupAccount('09912345678')).toBe('099-1234-5678');
    expect(normalizeLookupAccount('123 456 789')).toBe('123456789');
  });

  it('refuses anything else, including order numbers and phone numbers', () => {
    for (const input of ['', 'K1234567', '6045550123', '098-1234-5678', '12345678'])
      expect(normalizeLookupAccount(input)).toBeNull();
  });

  it('locks once failures, counting the try being decided, pass a limit', () => {
    const limits = INITIAL_POLICY.statusLookup;
    const none = { attempts: 0, found: 0 };
    const tally = (attempts: number, found = 0) => ({ attempts, found });
    // The 5th failed try is still answered; the 6th is refused.
    expect(isLookupLocked({ account: tally(5), client: none }, limits)).toBe(false);
    expect(isLookupLocked({ account: tally(6), client: none }, limits)).toBe(true);
    // Tries that found an order are not failures.
    expect(isLookupLocked({ account: tally(8, 3), client: none }, limits)).toBe(false);
    expect(isLookupLocked({ account: none, client: tally(21) }, limits)).toBe(true);
    expect(
      isLookupLocked({ account: tally(2), client: tally(2) }, { ...limits, failuresPerAccount: 1 }),
    ).toBe(true);
  });

  it('counts an IPv6 client by its /64 and an IPv4 client by its address', () => {
    expect(lookupClientKey('203.0.113.7')).toBe('203.0.113.7');
    expect(lookupClientKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(lookupClientKey('2001:db8:0:12:abcd::1')).toBe('2001:db8:0:12::/64');
    expect(lookupClientKey('2001:0db8:0000:0012:ffff:1:2:3')).toBe('2001:db8:0:12::/64');
    expect(lookupClientKey('2001:db8::5')).toBe('2001:db8:0:0::/64');
    expect(lookupClientKey('::1')).toBe('0:0:0:0::/64');
  });

  it('never shows drafts to customers', () => {
    expect(PUBLIC_STAGE_LABELS.draft).toBeNull();
    expect(PUBLIC_STAGE_LABELS.installed).toBe('Installed');
  });
});

describe('applicants', () => {
  it('counts only unanswered applications as open', () => {
    expect(isOpenApplicant('new')).toBe(true);
    expect(isOpenApplicant('interview')).toBe(true);
    expect(isOpenApplicant('accepted')).toBe(false);
    expect(isOpenApplicant('declined')).toBe(false);
  });
});
