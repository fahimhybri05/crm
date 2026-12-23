import { describe, expect, it } from 'vitest';
import {
  attributionNeedsReview,
  businessPolicySchema,
  catchUpPath,
  checkSameAccount,
  classifyAccountNumber,
  COMMISSION_STATUSES,
  COMMISSION_TRANSITIONS,
  commissionAfterService,
  contactsInNote,
  isMasked,
  INITIAL_POLICY,
  mapLegacyPayout,
  missingBookingContact,
  normalizeName,
  normalizePhone,
  parseBusinessDate,
  parseProducts,
  reconcile,
  SERVICE_STATUSES,
  SERVICE_TRANSITIONS,
  transitionCommission,
  transitionPath,
  transitionService,
  type BusinessPolicy,
  type OrderSnapshot,
} from '../src/index.js';

const policy = (change: Partial<BusinessPolicy> = {}): BusinessPolicy => ({
  ...INITIAL_POLICY,
  ...change,
});

describe('lifecycles', () => {
  it('accepts exactly the listed service transitions', () => {
    for (const from of SERVICE_STATUSES)
      for (const to of SERVICE_STATUSES)
        expect(transitionService(from, to).ok).toBe(SERVICE_TRANSITIONS[from].includes(to));
  });

  it('accepts exactly the listed commission transitions', () => {
    for (const from of COMMISSION_STATUSES)
      for (const to of COMMISSION_STATUSES)
        expect(transitionCommission(from, to).ok).toBe(COMMISSION_TRANSITIONS[from].includes(to));
  });

  it('forces a refused transition only with permission and a reason', () => {
    const force = (permitted: boolean, reason: string) =>
      transitionService('cancelled', 'booked', { permitted, reason });
    expect(force(false, 'typo')).toEqual({ ok: false, error: 'override_not_permitted' });
    expect(force(true, ' ')).toEqual({ ok: false, error: 'override_reason_required' });
    expect(force(true, 'typo')).toMatchObject({ ok: true, value: { forced: true } });
  });

  it('finds the steps between two statuses', () => {
    expect(transitionPath(SERVICE_TRANSITIONS, 'booked', 'installed')).toEqual([
      'scheduled',
      'installed',
    ]);
    expect(transitionPath(COMMISSION_TRANSITIONS, 'paid', 'paid')).toEqual([]);
    expect(transitionPath(COMMISSION_TRANSITIONS, 'void', 'paid')).toBeNull();
  });

  it('never moves an order backwards to match an older file', () => {
    expect(catchUpPath(COMMISSION_TRANSITIONS, 'missing', 'expected')).toEqual([]);
    expect(catchUpPath(COMMISSION_TRANSITIONS, 'paid', 'paid')).toEqual([]);
    expect(catchUpPath(COMMISSION_TRANSITIONS, 'expected', 'paid')).toEqual(['paid']);
    expect(catchUpPath(SERVICE_TRANSITIONS, 'installed', 'cancelled')).toBeNull();
  });

  it('couples commission to install, and to cancel while nothing is paid', () => {
    expect(commissionAfterService('installed', 'not_due')).toBe('expected');
    expect(commissionAfterService('cancelled', 'not_due')).toBe('void');
    expect(commissionAfterService('installed', 'paid')).toBe('paid');
    expect(commissionAfterService('cancelled', 'expected')).toBe('void');
    expect(commissionAfterService('cancelled', 'paid')).toBe('paid');
    expect(commissionAfterService('disconnected', 'expected')).toBe('expected');
  });
});

describe('policy', () => {
  it('validates the initial policy and rejects unknown or invalid settings', () => {
    expect(businessPolicySchema.parse(INITIAL_POLICY)).toEqual(INITIAL_POLICY);
    expect(businessPolicySchema.safeParse({ ...INITIAL_POLICY, extra: 1 }).success).toBe(false);
    expect(businessPolicySchema.safeParse(policy({ missingAfterDays: 0 })).success).toBe(false);
  });

  it('changes required contact details', () => {
    const none = { phone: null, email: null };
    const phone = { phone: '+16045550123', email: null };
    expect(missingBookingContact(phone, policy())).toEqual(['email']);
    expect(missingBookingContact(phone, policy({ bookingContact: 'phone' }))).toEqual([]);
    expect(missingBookingContact(phone, policy({ bookingContact: 'either' }))).toEqual([]);
    expect(missingBookingContact(none, policy({ bookingContact: 'either' }))).toHaveLength(2);
    expect(missingBookingContact(none, policy({ bookingContact: 'none' }))).toEqual([]);
  });

  it('changes how a second order on an account is handled', () => {
    const second = { existingOrders: 1, linkedToExisting: false };
    const linked = { existingOrders: 1, linkedToExisting: true };
    expect(checkSameAccount({ existingOrders: 0, linkedToExisting: false }, policy())).toBe(
      'allow',
    );
    expect(checkSameAccount(second, policy())).toBe('block');
    expect(checkSameAccount(linked, policy())).toBe('allow');
    expect(checkSameAccount(second, policy({ sameAccountOrders: 'warn' }))).toBe('warn');
    expect(checkSameAccount(linked, policy({ sameAccountOrders: 'block' }))).toBe('block');
  });

  it('changes when agent credit needs review', () => {
    const mismatch = {
      agentId: 'a',
      rule: 'folder' as const,
      portalLogin: { alias: 'x', agentId: null },
    };
    expect(attributionNeedsReview(mismatch, policy())).toBe(true);
    expect(attributionNeedsReview(mismatch, policy({ agentCredit: 'folder' }))).toBe(false);
    expect(attributionNeedsReview(mismatch, policy({ agentCredit: 'portal_login' }))).toBe(true);
    expect(attributionNeedsReview({ ...mismatch, rule: 'manual' }, policy())).toBe(false);
    expect(attributionNeedsReview({ ...mismatch, portalLogin: null }, policy())).toBe(false);
  });
});

describe('legacy payout', () => {
  it('never treats PAY2 as paid or confirmed, in either word order', () => {
    const expected = { ok: true, value: { commission: 'missing', confirmed: false } };
    expect(mapLegacyPayout('MISSING, PAY2', 'installed', policy())).toMatchObject(expected);
    expect(mapLegacyPayout('pay2,missing', 'installed', policy())).toMatchObject(expected);
  });

  it('voids missing commission on cancelled orders while the policy says so', () => {
    const run = (p: BusinessPolicy) => mapLegacyPayout('MISSING', 'cancelled', p);
    expect(run(policy())).toMatchObject({
      value: { commission: 'void', contradictsService: false },
    });
    expect(run(policy({ cancelledMissingCommission: 'missing' }))).toMatchObject({
      value: { commission: 'missing', contradictsService: true },
    });
  });

  it('flags contradictions and refuses to guess', () => {
    expect(mapLegacyPayout('CANCELLED', 'installed', policy())).toMatchObject({
      value: { commission: 'void', contradictsService: true },
    });
    expect(mapLegacyPayout('MISSING', 'scheduled', policy())).toMatchObject({
      value: { contradictsService: true },
    });
    expect(mapLegacyPayout(' ', 'installed', policy())).toEqual({ ok: false, error: 'blank' });
    expect(mapLegacyPayout('LATER', 'installed', policy())).toEqual({
      ok: false,
      error: 'unknown_value',
    });
  });
});

describe('identifiers', () => {
  it.each([
    ['099-1234-5678', { kind: 'account', type: 'wireline', needsReview: false }],
    ['123456789', { kind: 'account', type: 'ban_5g' }],
    ['014-1234-5678', { kind: 'account', type: 'other', needsReview: true }],
    ['2365550123', { kind: 'unresolved', reason: 'possible_phone' }],
    ['abc', { kind: 'unresolved', reason: 'format' }],
    ['  ', { kind: 'blank' }],
  ])('classifies %s', (value, expected) => {
    expect(classifyAccountNumber(value, policy())).toMatchObject(expected);
  });

  it('reads K numbers according to policy', () => {
    const run = (businessNumberMeaning: BusinessPolicy['businessNumberMeaning']) =>
      classifyAccountNumber('K1234567', policy({ businessNumberMeaning }));
    expect(run('unconfirmed')).toMatchObject({ kind: 'unresolved', reason: 'business_number' });
    expect(run('order_number')).toMatchObject({ kind: 'order_number' });
    expect(run('account_number')).toMatchObject({ kind: 'account', type: 'business' });
  });
});

describe('normalizers', () => {
  it('finds phone numbers and emails written in a note', () => {
    expect(
      contactsInNote(
        'Call +1 (416) 555-0100 or 416.555.0100; mail Pat@Example.test, pat@example.test',
      ),
    ).toEqual({ phones: ['+14165550100'], emails: ['pat@example.test'] });
  });

  it('tells a masked contact from one shown in full', () => {
    expect(isMasked('••• ••• 0177')).toBe(true);
    expect(isMasked('p•••@example.test')).toBe(true);
    expect(isMasked('+14165550100')).toBe(false);
    expect(isMasked('pat@example.test')).toBe(false);
  });

  it('does not read account, BAN or order numbers as phone numbers', () => {
    expect(contactsInNote('Acct 099-1234-5678, BAN 123456789, order 0001234567890')).toEqual({
      phones: [],
      emails: [],
    });
  });

  it('parses both date formats and reports a stripped time', () => {
    const date = (timeStripped: boolean) => ({
      ok: true,
      value: { date: '2026-09-04', timeStripped },
    });
    expect(parseBusinessDate('September 4, 2026')).toEqual(date(false));
    expect(parseBusinessDate('2026-09-04')).toEqual(date(false));
    expect(parseBusinessDate('September 4, 2026 10:00 AM (GMT+6)')).toEqual(date(true));
    expect(parseBusinessDate('February 30, 2026').ok).toBe(false);
    expect(parseBusinessDate('2026-02-30').ok).toBe(false);
    expect(parseBusinessDate('soon').ok).toBe(false);
  });

  it('normalizes phones and rejects bad lengths and letters', () => {
    expect(normalizePhone('(604) 555-0123')).toEqual({ ok: true, value: '+16045550123' });
    for (const bad of ['604555012', '0000123456789', 'Doe, Jane', ''])
      expect(normalizePhone(bad).ok).toBe(false);
  });

  it('normalizes names', () => {
    expect(normalizeName(' Doe,\n  Jane (1)')).toEqual({
      ok: true,
      value: { type: 'person', firstName: 'Jane', lastName: 'Doe' },
    });
    expect(normalizeName('Jane Doe.')).toMatchObject({ value: { firstName: 'Jane' } });
    expect(normalizeName('Example Trading Inc.')).toEqual({
      ok: true,
      value: { type: 'business', legalName: 'Example Trading Inc' },
    });
    expect(normalizeName(' (1)').ok).toBe(false);
  });

  it('maps product aliases and reports unknown tokens', () => {
    const aliases = new Map([['1.5GIG', 'INTERNET_1500']]);
    expect(parseProducts('1.5Gig, 1.5GIG, Mystery', aliases)).toEqual({
      codes: ['INTERNET_1500'],
      unknown: ['Mystery'],
    });
  });
});

describe('reconciliation', () => {
  const order = (change: Partial<OrderSnapshot> = {}): OrderSnapshot => ({
    service: 'installed',
    commission: 'expected',
    saleDate: '2026-09-01',
    installDate: '2026-09-01',
    attribution: { agentId: 'a', rule: 'folder', portalLogin: null },
    ...change,
  });
  const codes = (o: OrderSnapshot, today: string, p = policy()) =>
    reconcile(o, p, today).map((f) => f.rule);

  it('moves commission to missing only after the limit', () => {
    expect(codes(order(), '2026-10-01')).toEqual([]);
    expect(reconcile(order(), policy(), '2026-10-02')).toEqual([
      { rule: 'R4', severity: 'error', moveCommissionTo: 'missing' },
    ]);
    expect(codes(order(), '2026-10-02', policy({ missingAfterDays: 45 }))).toEqual([]);
  });

  it('flags contradictory statuses', () => {
    expect(codes(order({ commission: 'void' }), '2026-09-02')).toEqual(['R1']);
    expect(codes(order({ service: 'cancelled', commission: 'paid' }), '2026-09-02')).toEqual([
      'R2',
    ]);
    expect(codes(order({ commission: 'clawed_back' }), '2026-09-02')).toEqual(['R3']);
  });

  it('flags stalled and overdue installs', () => {
    const pending = { service: 'scheduled', commission: 'not_due' } as const;
    expect(codes(order({ ...pending, installDate: '2026-09-22' }), '2026-09-22')).toEqual([]);
    expect(codes(order({ ...pending, installDate: '2026-09-22' }), '2026-09-23')).toEqual([
      'R5',
      'R6',
    ]);
  });

  it('flags unresolved agent credit', () => {
    const attribution = {
      agentId: 'a',
      rule: 'folder',
      portalLogin: { alias: 'x', agentId: 'b' },
    } as const;
    expect(codes(order({ attribution }), '2026-09-02')).toEqual(['R8']);
  });
});
