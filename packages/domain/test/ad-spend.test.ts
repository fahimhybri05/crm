import { describe, expect, it } from 'vitest';
import {
  costPer,
  mapAdSpendHeaders,
  parseSpendAmount,
  parseSpendMonth,
  reachedRules,
  suggestMultipliers,
} from '../src/ad-spend.js';

describe('mapAdSpendHeaders', () => {
  it('finds the columns whatever their case, spacing or order', () => {
    expect(mapAdSpendHeaders(['Amount Spent (CAD)', ' Channel', 'Reporting  month'])).toEqual({
      ok: true,
      columns: { month: 'Reporting  month', source: ' Channel', amount: 'Amount Spent (CAD)' },
    });
  });

  it('names the columns it cannot find, and refuses two candidates for one', () => {
    expect(mapAdSpendHeaders(['month', 'notes'])).toEqual({
      ok: false,
      missing: ['source', 'amount'],
    });
    expect(mapAdSpendHeaders(['month', 'source', 'spend', 'cost'])).toEqual({
      ok: false,
      missing: ['amount'],
    });
  });
});

describe('parseSpendAmount', () => {
  it('reads dollars into cents without rounding errors', () => {
    expect(parseSpendAmount('1200')).toBe(120000);
    expect(parseSpendAmount('$1,200.50')).toBe(120050);
    expect(parseSpendAmount('1200.5')).toBe(120050);
    expect(parseSpendAmount('CAD 0.29')).toBe(29);
    expect(parseSpendAmount('19.99 cad')).toBe(1999);
  });

  it('refuses negatives, extra decimals, bad grouping and amounts over the limit', () => {
    for (const value of ['-5', '1.234', '12,00', 'abc', '', '10000000.01']) {
      expect(parseSpendAmount(value), value).toBeNull();
    }
    expect(parseSpendAmount('10,000,000.00')).toBe(1_000_000_000);
  });
});

describe('parseSpendMonth', () => {
  it('reads the usual month spellings', () => {
    expect(parseSpendMonth('2026-11')).toBe('2026-11');
    expect(parseSpendMonth('2026-11-05')).toBe('2026-11');
    expect(parseSpendMonth('Nov 2026')).toBe('2026-11');
    expect(parseSpendMonth('November 2026')).toBe('2026-11');
    expect(parseSpendMonth('Sept. 2026')).toBe('2026-09');
    expect(parseSpendMonth('3/2027')).toBe('2027-03');
  });

  it('refuses what is not a month', () => {
    for (const value of ['2026-13', '13/2026', 'Ma 2026', 'Junee 2026', '2026', '']) {
      expect(parseSpendMonth(value), value).toBeNull();
    }
  });
});

describe('costPer', () => {
  it('rounds half up to the cent, and gives nothing for no orders', () => {
    expect(costPer(100000, 3)).toBe(33333);
    expect(costPer(5, 2)).toBe(3);
    expect(costPer(100000, 0)).toBeNull();
    expect(costPer(0, 12)).toBeNull();
  });
});

describe('multiplier suggestions', () => {
  const rules = [
    { fromInstalls: 250, basisPoints: 15000, sourceCode: null },
    { fromInstalls: 300, basisPoints: 20000, sourceCode: null },
    { fromInstalls: 200, basisPoints: 12000, sourceCode: 'FB' },
  ];

  it('keeps only the highest threshold reached per source', () => {
    expect(reachedRules(199, rules)).toEqual([]);
    expect(reachedRules(260, rules)).toEqual([rules[0], rules[2]]);
    expect(reachedRules(300, rules)).toEqual([rules[1], rules[2]]);
  });

  it('offers each rule to the agents without a multiplier for its source', () => {
    expect(
      suggestMultipliers({
        installCount: 260,
        rules,
        agentIds: ['a', 'b'],
        existing: [
          { agentId: 'a', sourceCode: null, basisPoints: 15000 },
          { agentId: 'a', sourceCode: 'FB', basisPoints: 12000 },
          { agentId: 'b', sourceCode: 'FB', basisPoints: 12000 },
        ],
      }),
    ).toEqual([{ rule: rules[0], agentIds: ['b'] }]);
  });

  it('never offers a source rule that would replace a higher every-source multiplier', () => {
    const fb = [{ fromInstalls: 200, basisPoints: 15000, sourceCode: 'FB' }];
    const offer = (basisPoints: number) =>
      suggestMultipliers({
        installCount: 200,
        rules: fb,
        agentIds: ['a'],
        existing: [{ agentId: 'a', sourceCode: null, basisPoints }],
      });
    expect(offer(20000)).toEqual([]);
    expect(offer(15000)).toEqual([]);
    expect(offer(12000)).toEqual([{ rule: fb[0], agentIds: ['a'] }]);
  });
});
