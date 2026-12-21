import { describe, expect, it } from 'vitest';
import {
  agentCard,
  businessPolicySchema,
  checkProductRule,
  desiredLines,
  earnsCommission,
  INITIAL_POLICY,
  lineAmount,
  multiplierFor,
  planCommission,
  resolveRate,
  tierCard,
  tierFor,
  type ActiveLine,
  type CommissionContext,
  type OrderForCommission,
  type ProductRule,
  type RateEntry,
  earnsPayoutOn,
} from '../src/index.js';

const GIG = 'product-gig';
const BIZ = 'product-biz-gig';
const FIVE_G = 'product-5g';
const TV = 'product-tv';
const AGENT = 'agent-a';
const FACEBOOK = 'source-facebook';
const WALK_IN = 'source-walk-in';

const rule = (id: string, change: Partial<ProductRule> = {}): ProductRule => ({
  id,
  mode: 'own_rate',
  refProductId: null,
  flatAmountCents: null,
  ...change,
});
const products = new Map<string, ProductRule>([
  [GIG, rule(GIG)],
  [BIZ, rule(BIZ, { mode: 'same_as_product', refProductId: GIG })],
  [FIVE_G, rule(FIVE_G, { mode: 'flat', flatAmountCents: 2500n })],
  [TV, rule(TV)],
]);

let entryId = 0;
const entry = (change: Partial<RateEntry> & Pick<RateEntry, 'card'>): RateEntry => ({
  id: `entry-${(entryId += 1)}`,
  productId: GIG,
  sourceId: null,
  amountCents: 10000n,
  effectiveFrom: '2026-09-01',
  ...change,
});
const entries: RateEntry[] = [
  entry({ card: agentCard(AGENT), amountCents: 10000n }),
  entry({ card: agentCard(AGENT), sourceId: FACEBOOK, amountCents: 12000n }),
  entry({ card: agentCard(AGENT), amountCents: 11000n, effectiveFrom: '2026-11-01' }),
  entry({ card: tierCard(1), amountCents: 20000n }),
  entry({ card: tierCard(2), amountCents: 25000n }),
];

describe('resolveRate', () => {
  it('prefers the source rate, then the any-source rate in force on the date', () => {
    const at = (source: string, on: string) =>
      resolveRate(entries, products, agentCard(AGENT), GIG, source, on).rateCents;
    expect(at(FACEBOOK, '2026-10-15')).toBe(12000n);
    expect(at(WALK_IN, '2026-10-15')).toBe(10000n);
    expect(at(WALK_IN, '2026-11-01')).toBe(11000n);
  });

  it('takes the entry saved last when two start on the same date', () => {
    const corrected = [
      ...entries,
      entry({
        card: agentCard(AGENT),
        productId: GIG,
        amountCents: 13000n,
        effectiveFrom: '2026-11-01',
      }),
    ];
    expect(
      resolveRate(corrected, products, agentCard(AGENT), GIG, WALK_IN, '2026-11-02').rateCents,
    ).toBe(13000n);
  });

  it('uses the reference product for same-as products', () => {
    const rate = resolveRate(entries, products, agentCard(AGENT), BIZ, WALK_IN, '2026-10-15');
    expect(rate).toMatchObject({ rateCents: 10000n, missing: false, rateProductId: GIG });
  });

  it('falls back to the flat amount, and flags a missing rate as $0', () => {
    expect(
      resolveRate(entries, products, agentCard(AGENT), FIVE_G, WALK_IN, '2026-10-15'),
    ).toMatchObject({ rateCents: 2500n, missing: false });
    expect(
      resolveRate(entries, products, agentCard(AGENT), TV, WALK_IN, '2026-10-15'),
    ).toMatchObject({ rateCents: 0n, missing: true, entryId: null });
    expect(
      resolveRate(entries, products, agentCard(AGENT), GIG, WALK_IN, '2026-08-31'),
    ).toMatchObject({ missing: true });
  });

  it('treats a cleared rate as missing from its date', () => {
    const cleared = [
      ...entries,
      entry({ card: agentCard(AGENT), amountCents: null, effectiveFrom: '2026-12-01' }),
    ];
    expect(
      resolveRate(cleared, products, agentCard(AGENT), GIG, WALK_IN, '2026-12-05').missing,
    ).toBe(true);
  });
});

describe('checkProductRule', () => {
  it('refuses cycles, chains and missing references', () => {
    const map = new Map(products);
    expect(checkProductRule(rule('x', { mode: 'same_as_product' }), map)).toBe('missing_reference');
    expect(checkProductRule(rule('x', { mode: 'same_as_product', refProductId: 'x' }), map)).toBe(
      'self_reference',
    );
    expect(checkProductRule(rule('x', { mode: 'same_as_product', refProductId: BIZ }), map)).toBe(
      'reference_chain',
    );
    expect(checkProductRule(rule(GIG, { mode: 'same_as_product', refProductId: TV }), map)).toBe(
      'reference_chain',
    );
    expect(checkProductRule(rule('x', { mode: 'same_as_product', refProductId: GIG }), map)).toBe(
      null,
    );
  });
});

describe('tiers, multipliers and amounts', () => {
  it('picks the tier by install count', () => {
    const minimums = INITIAL_POLICY.commission.tierMinimums;
    expect([0, 199, 200, 249, 250, 900].map((count) => tierFor(count, minimums))).toEqual([
      1, 1, 2, 2, 3, 3,
    ]);
  });

  it('prefers the source multiplier, else the all-sources one, else 1', () => {
    const multipliers = [
      { id: 'm1', agentId: AGENT, month: '2026-11', sourceId: FACEBOOK, basisPoints: 20000 },
      { id: 'm2', agentId: AGENT, month: '2026-11', sourceId: null, basisPoints: 15000 },
    ];
    expect(multiplierFor(multipliers, AGENT, '2026-11', FACEBOOK)).toBe(20000);
    expect(multiplierFor(multipliers, AGENT, '2026-11', WALK_IN)).toBe(15000);
    expect(multiplierFor(multipliers, AGENT, '2026-10', WALK_IN)).toBe(10000);
  });

  it('rounds half away from zero', () => {
    expect(lineAmount(333n, 1, 15000)).toBe(500n);
    expect(lineAmount(333n, 3, 10000)).toBe(999n);
    expect(lineAmount(-333n, 1, 15000)).toBe(-500n);
  });

  it('checks the tier minimums in the policy', () => {
    const parse = (tierMinimums: number[]) =>
      businessPolicySchema.safeParse({
        ...INITIAL_POLICY,
        commission: { ...INITIAL_POLICY.commission, tierMinimums },
      }).success;
    expect(parse([0, 200, 250])).toBe(true);
    expect(parse([10, 200])).toBe(false);
    expect(parse([0, 250, 200])).toBe(false);
  });
});

const order = (change: Partial<OrderForCommission> = {}): OrderForCommission => ({
  id: 'order-1',
  agentId: AGENT,
  agentEarnsPayout: true,
  sourceId: FACEBOOK,
  installDate: '2026-11-10',
  installed: true,
  providerClawedBack: false,
  lines: [
    { id: 'line-1', productId: GIG, quantity: 1 },
    { id: 'line-2', productId: TV, quantity: 2 },
  ],
  ...change,
});
const context = (tier = 1): CommissionContext => ({
  entries,
  products,
  multipliers: [],
  tierOf: () => tier,
});
const written = (lines: ReturnType<typeof desiredLines>): ActiveLine[] =>
  lines.map((line, index) => ({ ...line, countsIn: line.month, id: `written-${index}` }));
const open = { isMonthOpen: () => true, adjustmentMonth: '2026-12' };

describe('earnsCommission', () => {
  it('counts installed and disconnected orders, not cancelled or open ones', () => {
    expect(['installed', 'disconnected'].map(earnsCommission)).toEqual([true, true]);
    expect(['draft', 'booked', 'scheduled', 'cancelled'].some(earnsCommission)).toBe(false);
  });
});

describe('desiredLines', () => {
  it('makes a dealer and an agent line per product line, in the install month', () => {
    const lines = desiredLines(order(), context());
    expect(lines.map((line) => [line.layer, line.productId, line.amountCents, line.month])).toEqual(
      [
        ['dealer', GIG, 20000n, '2026-11'],
        ['agent', GIG, 12000n, '2026-11'],
        ['dealer', TV, 0n, '2026-11'],
        ['agent', TV, 0n, '2026-11'],
      ],
    );
    expect(lines.filter((line) => line.rateMissing)).toHaveLength(2);
  });

  it("pays the dealer's own agent nothing", () => {
    const lines = desiredLines(order({ agentEarnsPayout: false }), context());
    expect(lines.every((line) => line.layer === 'dealer')).toBe(true);
  });

  it('has no lines before install, after a cancel or after a provider clawback', () => {
    expect(desiredLines(order({ installed: false }), context())).toEqual([]);
    expect(desiredLines(order({ installDate: null }), context())).toEqual([]);
    expect(desiredLines(order({ providerClawedBack: true }), context())).toEqual([]);
  });

  it('applies the multiplier to agent lines only, and keeps it on the line', () => {
    const lines = desiredLines(order(), {
      ...context(),
      multipliers: [
        { id: 'm', agentId: AGENT, month: '2026-11', sourceId: null, basisPoints: 20000 },
      ],
    });
    const gig = lines.filter((line) => line.productId === GIG);
    expect(gig.map((line) => [line.layer, line.amountCents, line.basisPoints])).toEqual([
      ['dealer', 20000n, null],
      ['agent', 24000n, 20000],
    ]);
  });
});

describe('planCommission', () => {
  it('changes nothing when the order is as written, even after a rate change', () => {
    const lines = written(desiredLines(order(), context()));
    const later = [
      ...entries,
      entry({ card: agentCard(AGENT), sourceId: FACEBOOK, amountCents: 1n }),
    ];
    const desired = desiredLines(order(), { ...context(), entries: later });
    expect(planCommission(lines, desired, open)).toEqual({ create: [], reverse: [] });
  });

  it('replaces lines whose rate changed when the month is recalculated', () => {
    const lines = written(desiredLines(order(), context()));
    const later = [...entries, entry({ card: tierCard(1), productId: TV, amountCents: 500n })];
    const plan = planCommission(lines, desiredLines(order(), { ...context(), entries: later }), {
      ...open,
      reprice: '2026-11',
    });
    expect(plan.reverse).toEqual([{ lineId: 'written-2', kind: 'void', month: '2026-11' }]);
    expect(plan.create.map((line) => [line.layer, line.productId, line.amountCents])).toEqual([
      ['dealer', TV, 1000n],
    ]);
  });

  it('keeps the rates of lines earned for another month when a month is recalculated', () => {
    const lines = written(desiredLines(order(), context()));
    const later = [...entries, entry({ card: tierCard(1), productId: TV, amountCents: 500n })];
    const plan = planCommission(lines, desiredLines(order(), { ...context(), entries: later }), {
      ...open,
      reprice: '2026-12',
    });
    expect(plan).toEqual({ create: [], reverse: [] });
  });

  it('reprices dealer lines when the tier changes, and leaves agent lines alone', () => {
    const lines = written(desiredLines(order(), context(1)));
    const plan = planCommission(lines, desiredLines(order(), context(2)), open);
    expect(plan.reverse.map((reversal) => reversal.lineId)).toEqual(['written-0', 'written-2']);
    expect(plan.create.map((line) => [line.layer, line.tier, line.amountCents])).toEqual([
      ['dealer', 2, 25000n],
      ['dealer', 2, 0n],
    ]);
  });

  it('keeps the written rate when a multiplier change replaces a line, even a $0 one', () => {
    const lines = written(desiredLines(order(), context()));
    const later = [
      ...entries,
      entry({ card: agentCard(AGENT), productId: TV, amountCents: 3000n }),
      entry({ card: agentCard(AGENT), sourceId: FACEBOOK, amountCents: 99000n }),
    ];
    const doubled = desiredLines(order(), {
      ...context(),
      entries: later,
      multipliers: [
        { id: 'm', agentId: AGENT, month: '2026-11', sourceId: null, basisPoints: 20000 },
      ],
    });
    const plan = planCommission(lines, doubled, open);
    expect(plan.reverse.map((reversal) => reversal.lineId)).toEqual(['written-1', 'written-3']);
    expect(
      plan.create.map((line) => [
        line.productId,
        line.rateCents,
        line.rateMissing,
        line.amountCents,
      ]),
    ).toEqual([
      [GIG, 12000n, false, 24000n],
      [TV, 0n, true, 0n],
    ]);
  });

  it('voids lines of an open month and claws back lines of a closed one', () => {
    const lines = written(desiredLines(order(), context()));
    const cancelled = desiredLines(order({ installed: false }), context());
    expect(planCommission(lines, cancelled, open).reverse.map((r) => r.kind)).toEqual([
      'void',
      'void',
      'void',
      'void',
    ]);
    const closed = planCommission(lines, cancelled, { ...open, isMonthOpen: () => false });
    expect(closed.reverse.map((r) => [r.kind, r.month])).toContainEqual(['clawback', '2026-12']);
  });

  it('lands a new line of a closed month in the adjustment month, and stays stable there', () => {
    const closedNovember = {
      isMonthOpen: (m: string) => m !== '2026-11',
      adjustmentMonth: '2026-12',
    };
    const plan = planCommission([], desiredLines(order(), context()), closedNovember);
    expect(
      plan.create.every((line) => line.month === '2026-11' && line.countsIn === '2026-12'),
    ).toBe(true);
    const landed = plan.create.map((line, index) => ({ ...line, id: `landed-${index}` }));
    expect(planCommission(landed, desiredLines(order(), context()), closedNovember)).toEqual({
      create: [],
      reverse: [],
    });
    const cancelled = planCommission(landed, [], closedNovember);
    expect(cancelled.reverse.map((r) => [r.kind, r.month])).toEqual(
      landed.map(() => ['void', '2026-12']),
    );
  });

  it('lets the agent keep written pay when the business rules say so', () => {
    const lines = written(desiredLines(order(), context()));
    const plan = planCommission(lines, [], {
      ...open,
      agentKeepsOnReversal: true,
      orderStoppedEarning: true,
    });
    expect(plan.reverse.map((r) => r.lineId)).toEqual(['written-0', 'written-2']);
  });

  it('moves lines when the install month, the agent or a product changes', () => {
    const lines = written(desiredLines(order(), context()));
    const moved = desiredLines(order({ installDate: '2026-12-02' }), context());
    const plan = planCommission(lines, moved, open);
    expect(plan.reverse).toHaveLength(4);
    expect(plan.create.every((line) => line.month === '2026-12')).toBe(true);

    const reassigned = desiredLines(order({ agentId: 'agent-b' }), context());
    const swap = planCommission(lines, reassigned, open);
    expect(swap.reverse).toHaveLength(4);
    expect(
      swap.create.filter((line) => line.layer === 'agent').every((l) => l.agentId === 'agent-b'),
    ).toBe(true);

    const fewer = desiredLines(
      order({ lines: [{ id: 'line-1', productId: GIG, quantity: 1 }] }),
      context(),
    );
    expect(planCommission(lines, fewer, open)).toMatchObject({
      create: [],
      reverse: [
        { lineId: 'written-2', kind: 'void' },
        { lineId: 'written-3', kind: 'void' },
      ],
    });
  });

  it('creates new lines when a cancelled order is installed again', () => {
    const plan = planCommission([], desiredLines(order(), context()), open);
    expect(plan.create).toHaveLength(4);
  });
});

describe('earnsPayoutOn', () => {
  const agent = { agentId: 'a', agentEarnsPayout: true };
  const dealer = { layer: 'dealer' as const, agentId: 'a' };
  const pay = { layer: 'agent' as const, agentId: 'a' };

  it('follows the setting now while the install month is open', () => {
    expect(earnsPayoutOn({ ...agent, agentEarnsPayout: false }, [dealer, pay], false)).toBe(false);
  });

  it('keeps the standing the agent had when the month closed', () => {
    expect(earnsPayoutOn({ ...agent, agentEarnsPayout: false }, [dealer, pay], true)).toBe(true);
    expect(earnsPayoutOn(agent, [dealer], true)).toBe(false);
  });

  it('follows the setting now for an agent with no lines on the order', () => {
    expect(earnsPayoutOn({ agentId: 'b', agentEarnsPayout: true }, [dealer, pay], true)).toBe(true);
  });
});
