import { describe, expect, it } from 'vitest';
import {
  detectMapping,
  INITIAL_POLICY,
  looksLikeCredentials,
  missingColumns,
  parseAddress,
  planImportRow,
  REDACTED_NOTE,
} from '../src/index.js';

const references = {
  agents: new Map([['EXAMPLE', 'agent-1']]),
  sources: new Map([['SALES_CALL', 'source-1']]),
  products: new Map([
    ['500 MBPS', 'INTERNET_500'],
    ['PLUS', 'TV_PLUS'],
  ]),
};
const row = {
  Name: 'Doe, Jane (1)',
  Status: 'Installed',
  Products: '500 Mbps, PLUS',
  'PAY STATUS': 'PAID',
  'Account Number': '099-1234-5678',
  'Order Number': '0000123456789',
  Phone: '(604) 555-0123',
  'Install Date': 'September 5, 2026',
  'Sale Date': 'September 4, 2026',
  Email: 'Jane@Example.test',
  Address: '12 MAIN ST,\nCALGARY, AB, t2t2t2',
  Agent: 'EXAMPLE',
  Source: 'SALES CALL',
  Ref: 'Yes',
  Notes: '',
};
const plan = (change: Partial<typeof row> = {}) =>
  planImportRow({ ...row, ...change }, detectMapping(Object.keys(row)), references, INITIAL_POLICY);
const codes = (change: Partial<typeof row>) => plan(change).issues.map((issue) => issue.code);

describe('column mapping', () => {
  it('accepts both monthly layouts in any order and lists what is missing', () => {
    expect(detectMapping(['property', 'Name'])).toEqual({ property: 'payout', Name: 'name' });
    expect(missingColumns(detectMapping(['Name', 'Status']))).toEqual([
      'payout',
      'saleDate',
      'agent',
      'source',
    ]);
  });
});

describe('addresses', () => {
  it('splits what is certain and leaves the rest empty', () => {
    expect(parseAddress('12 MAIN ST, CALGARY, AB, T2T 2T2')).toEqual({
      street: '12 Main St',
      city: 'Calgary',
      province: 'AB',
      postalCode: 'T2T 2T2',
    });
    expect(parseAddress('12 MAIN ST CALGARY, AB, T2T2T2')).toMatchObject({
      city: null,
      province: 'AB',
    });
    expect(parseAddress('somewhere')).toEqual({
      street: 'Somewhere',
      city: null,
      province: null,
      postalCode: null,
    });
  });
});

describe('credentials in notes', () => {
  it.each([['User1234 (March 1, 2000)\nUser1234@ ( x )'], ['password: hunter2'], ['PIN = 1234']])(
    'detects %j',
    (note) => {
      expect(looksLikeCredentials(note)).toBe(true);
    },
  );
  it.each([['email jane@example.test'], ['OASYS login Example but other'], ['Pin the cable']])(
    'ignores %j',
    (note) => {
      expect(looksLikeCredentials(note)).toBe(false);
    },
  );
});

describe('row plan', () => {
  it('plans a clean row', () => {
    const { order, issues } = plan();
    expect(issues).toEqual([]);
    expect(order).toMatchObject({
      customer: { firstName: 'Jane', phone: '+16045550123', email: 'jane@example.test' },
      address: { province: 'AB', postalCode: 'T2T 2T2' },
      account: { number: '099-1234-5678', type: 'wireline' },
      orderNumber: '0000123456789',
      commission: 'paid',
      productCodes: ['INTERNET_500', 'TV_PLUS'],
      refFlag: true,
    });
  });

  it.each([
    [{ Name: '' }, 'NAME_BLANK'],
    [{ Status: 'Lost' }, 'STATUS_UNKNOWN'],
    [{ 'Sale Date': '' }, 'SALE_DATE_INVALID'],
    [{ 'Install Date': 'soon' }, 'INSTALL_DATE_INVALID'],
    [{ 'Install Date': 'September 3, 2026' }, 'INSTALL_BEFORE_SALE'],
    [{ Agent: 'X' }, 'AGENT_UNKNOWN'],
    [{ Source: 'X' }, 'SOURCE_UNKNOWN'],
  ])('blocks %j', (change, code) => {
    expect(plan(change).order).toBeNull();
    expect(codes(change)).toContain(code);
  });

  it.each([
    [{ 'Account Number': '' }, 'ACCOUNT_BLANK'],
    [{ 'Account Number': '014-1234-5678' }, 'ACCOUNT_FORMAT'],
    [{ 'Account Number': '2365550123' }, 'ACCOUNT_UNRECOGNISED'],
    [{ 'Order Number': '123' }, 'ORDER_NUMBER_FORMAT'],
    [{ Phone: '123' }, 'PHONE_INVALID'],
    [{ Email: 'x' }, 'EMAIL_INVALID'],
    [{ Phone: '', Email: '' }, 'CONTACT_MISSING'],
    [{ Address: '' }, 'ADDRESS_BLANK'],
    [{ Address: '12 Main St' }, 'ADDRESS_INCOMPLETE'],
    [{ Products: '' }, 'PRODUCT_BLANK'],
    [{ Products: '500 Mbps, X' }, 'PRODUCT_UNKNOWN'],
    [{ 'PAY STATUS': '' }, 'PAYOUT_BLANK'],
    [{ 'PAY STATUS': 'CANCELLED' }, 'STATUS_CONFLICT'],
    [{ 'Install Date': '' }, 'INSTALL_DATE_BLANK'],
    [{ Notes: 'FRAUD ALERT' }, 'NOTE_FRAUD'],
    [{ Notes: '00 activation credit' }, 'NOTE_AMOUNT_LOST'],
  ])('imports %j with a warning', (change, code) => {
    expect(plan(change).order).not.toBeNull();
    expect(codes(change)).toContain(code);
  });

  it('takes the one phone number and email address a note holds when their columns are blank', () => {
    const planned = plan({
      Phone: '',
      Email: '',
      Notes:
        'Acct 099-1234-5678, BAN 123456789, order 0000123456789. Call 604.555.0188 or mail J.Doe@Example.test',
    });
    expect(planned.order?.customer).toMatchObject({
      phone: '+16045550188',
      email: 'j.doe@example.test',
    });
    expect(planned.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(['PHONE_FROM_NOTE', 'EMAIL_FROM_NOTE']),
    );
    expect(planned.issues.map((issue) => issue.code)).not.toContain('CONTACT_MISSING');
  });

  it('keeps the columns, and chooses nothing when a note holds several numbers', () => {
    expect(plan({ Notes: 'Other number 604 555 0199' }).order?.customer.phone).toBe('+16045550123');
    const several = plan({ Phone: '', Notes: 'Home (604) 555-0188, cell +1 604 555 0199' });
    expect(several.order?.customer.phone).toBeNull();
    expect(several.issues.map((issue) => issue.code)).toContain('PHONE_IN_NOTE');
    expect(plan({ Phone: '', Notes: 'Account 099-1234-5678' }).order?.customer.phone).toBeNull();
  });

  it('marks unconfirmed meanings', () => {
    expect(plan().usesUnconfirmedPolicy).toBe(false);
    expect(plan({ 'PAY STATUS': 'MISSING, PAY2' }).usesUnconfirmedPolicy).toBe(true);
    expect(plan({ 'Account Number': 'K1234567' })).toMatchObject({
      usesUnconfirmedPolicy: true,
      order: { account: null, orderNumber: '0000123456789' },
    });
  });

  it('removes sign-in details and reads the portal login', () => {
    expect(plan({ Notes: 'User1234@ x' }).order?.note).toBe(REDACTED_NOTE);
    expect(plan({ Notes: 'OASYS login Pat but EXAMPLE per folder rule' }).order?.portalLogin).toBe(
      'Pat',
    );
  });

  it('does not report missing contact when the file has no contact columns', () => {
    const october = Object.fromEntries(
      Object.entries(row).filter(([header]) => header !== 'Phone' && header !== 'Email'),
    );
    const result = planImportRow(
      october,
      detectMapping(Object.keys(october)),
      references,
      INITIAL_POLICY,
    );
    expect(result.issues).toEqual([]);
  });
});
