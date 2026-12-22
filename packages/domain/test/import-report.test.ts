import { describe, expect, it } from 'vitest';
import {
  compareCounts,
  createImportReport,
  detectMapping,
  INITIAL_POLICY,
  MAX_UNRESOLVED_LISTED,
  missingColumns,
  placeholderAgentCode,
  planImportRow,
  type RowFacts,
} from '../src/index.js';

const references = {
  agents: new Map([['EXAMPLE', 'agent-1']]),
  sources: new Map([['SALES_CALL', 'source-1']]),
  products: new Map([['500 MBPS', 'INTERNET_500']]),
};
const row = {
  Name: 'Doe, Jane',
  Status: 'Installed',
  Products: '500 Mbps',
  'PAY STATUS': 'PAID',
  'Account Number': '099-1234-5678',
  'Install Date': 'September 5, 2026',
  'Sale Date': 'September 4, 2026',
  Agent: 'EXAMPLE',
  Source: 'SALES CALL',
};
const plan = (change: Partial<typeof row> = {}, saleMonth: string | null = null) =>
  planImportRow(
    { ...row, ...change },
    detectMapping(Object.keys(row)),
    references,
    INITIAL_POLICY,
    {
      saleMonth,
    },
  );
const facts = (change: Partial<RowFacts> = {}): RowFacts => ({
  month: '2026-09',
  status: 'installed',
  payout: 'paid',
  unresolved: [],
  identifiers: [],
  ...change,
});

describe('file month', () => {
  it('makes the sale date column optional', () => {
    const mapping = detectMapping(['Name', 'Status', 'PAY STATUS', 'Agent', 'Source']);
    expect(missingColumns(mapping)).toEqual(['saleDate']);
    expect(missingColumns(mapping, { saleMonth: '2026-09-01' })).toEqual([]);
  });

  it('fills a blank sale date with the first day of the month and says so', () => {
    const result = plan({ 'Sale Date': '', 'Install Date': '' }, '2026-09-01');
    expect(result.order?.saleDate).toBe('2026-09-01');
    expect(result.issues.find((issue) => issue.code === 'SALE_DATE_FROM_MONTH')?.severity).toBe(
      'info',
    );
    expect(result.facts.month).toBe('2026-09');
  });

  it('keeps a written sale date and never replaces an unreadable one', () => {
    expect(plan({}, '2026-10-01').order?.saleDate).toBe('2026-09-04');
    const unreadable = plan({ 'Sale Date': 'soon' }, '2026-09-01');
    expect(unreadable.order).toBeNull();
    expect(unreadable.facts.month).toBeNull();
  });

  it('refuses a blank sale date when no month was given', () => {
    expect(plan({ 'Sale Date': '' }).issues.map((issue) => issue.code)).toContain(
      'SALE_DATE_INVALID',
    );
  });
});

describe('row facts', () => {
  it('lists every value that matches nothing registered', () => {
    const result = plan({
      Agent: 'Newbie',
      Source: 'Billboard',
      Status: 'Pending',
      Products: '500 Mbps, Fax',
      'PAY STATUS': 'MAYBE',
    });
    expect(result.order).toBeNull();
    expect(result.facts.unresolved).toEqual([
      { field: 'status', value: 'Pending' },
      { field: 'agent', value: 'Newbie' },
      { field: 'source', value: 'Billboard' },
      { field: 'products', value: 'Fax' },
    ]);
    expect(result.facts.status).toBe('pending');
  });

  it('lists an unknown payout value but not a blank one', () => {
    expect(plan({ 'PAY STATUS': 'MAYBE' }).facts.unresolved).toEqual([
      { field: 'payout', value: 'MAYBE' },
    ]);
    expect(plan({ 'PAY STATUS': '' }).facts.unresolved).toEqual([]);
  });

  it('counts the payout as the commission status the row is saved with', () => {
    expect(plan().facts.payout).toBe('paid');
    expect(plan({ 'PAY STATUS': 'Maybe' }).facts.payout).toBe('not_due');
    expect(plan({ 'PAY STATUS': '' }).facts.payout).toBe('not_due');
  });

  it('keeps the identifiers the row is saved with', () => {
    expect(plan().facts.identifiers).toEqual(['099-1234-5678']);
    expect(plan({ 'Account Number': '' }).facts.identifiers).toEqual([]);
  });
});

describe('import report', () => {
  it('counts rows per month and status, sorted, with undated rows last', () => {
    const report = createImportReport();
    report.add(facts({ month: '2026-10' }));
    report.add(facts({ month: null, status: 'installed' }));
    report.add(facts());
    report.add(facts({ status: 'cancelled', payout: 'void' }));
    report.add(facts());
    expect(report.result().payouts).toEqual([
      { month: '2026-09', status: 'paid', rows: 2 },
      { month: '2026-09', status: 'void', rows: 1 },
      { month: '2026-10', status: 'paid', rows: 1 },
      { month: null, status: 'paid', rows: 1 },
    ]);
    expect(report.result().months).toEqual([
      { month: '2026-09', status: 'cancelled', rows: 1 },
      { month: '2026-09', status: 'installed', rows: 2 },
      { month: '2026-10', status: 'installed', rows: 1 },
      { month: null, status: 'installed', rows: 1 },
    ]);
  });

  it('counts each unresolved value once per row, ignoring case', () => {
    const report = createImportReport();
    const newbie = { field: 'agent' as const, value: 'Newbie' };
    report.add(facts({ unresolved: [newbie, newbie] }));
    report.add(facts({ unresolved: [{ field: 'agent', value: 'NEWBIE' }] }));
    report.add(facts({ unresolved: [{ field: 'source', value: 'Billboard' }] }));
    expect(report.result().unresolved).toEqual([
      { field: 'agent', value: 'Newbie', rows: 2 },
      { field: 'source', value: 'Billboard', rows: 1 },
    ]);
  });

  it(`lists at most ${MAX_UNRESOLVED_LISTED} unresolved values`, () => {
    const report = createImportReport();
    for (let i = 0; i < MAX_UNRESOLVED_LISTED + 5; i += 1)
      report.add(facts({ unresolved: [{ field: 'products', value: `P${i}` }] }));
    expect(report.result().unresolved).toHaveLength(MAX_UNRESOLVED_LISTED);
  });

  it('counts every row that shares an account or order number', () => {
    const report = createImportReport();
    report.add(facts({ identifiers: ['099-1111-1111'] }));
    report.add(facts({ identifiers: ['099-1111-1111', '0000000000001'] }));
    report.add(facts({ identifiers: ['099-2222-2222', '0000000000001'] }));
    report.add(facts({ identifiers: ['099-3333-3333'] }));
    report.add(facts({ identifiers: ['099-4444-4444', '099-4444-4444'] }));
    expect(report.result().duplicateRows).toBe(3);
  });
});

describe('count comparison', () => {
  it('pairs the file with what was saved and flags each difference', () => {
    const result = compareCounts(
      [
        { month: '2026-09', status: 'installed', rows: 3 },
        { month: '2026-09', status: 'cancelled', rows: 1 },
        { month: null, status: 'pending', rows: 1 },
      ],
      [
        { month: '2026-09', status: 'installed', rows: 3 },
        { month: '2026-09', status: 'disconnected', rows: 1 },
      ],
    );
    expect(result).toEqual([
      { month: '2026-09', status: 'cancelled', source: 1, imported: 0, matches: false },
      { month: '2026-09', status: 'disconnected', source: 0, imported: 1, matches: false },
      { month: '2026-09', status: 'installed', source: 3, imported: 3, matches: true },
      { month: null, status: 'pending', source: 1, imported: 0, matches: false },
    ]);
  });
});

describe('placeholder agent code', () => {
  it('keeps letters and digits and joins the rest with underscores', () => {
    expect(placeholderAgentCode('saiful')).toBe('SAIFUL');
    expect(placeholderAgentCode(' Abed H. (old) ')).toBe('ABED_H_OLD');
    expect(placeholderAgentCode('---')).toBeNull();
    expect(placeholderAgentCode('x'.repeat(60))).toHaveLength(50);
  });
});
