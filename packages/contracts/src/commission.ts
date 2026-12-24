import {
  COMMISSION_LAYERS,
  COMMISSION_LINE_KINDS,
  COMMISSION_MODES,
  isIsoMonth,
  UNIT_MULTIPLIER,
} from '@crm/domain';
import { z } from 'zod';
import {
  dateOnly,
  id,
  idParams,
  page,
  pageQuery,
  queryFlag,
  text,
  timestamp,
  version,
} from './common.js';
import { endpoint } from './endpoint.js';

const tag = 'commission-engine';
const MAX_CENTS = 100_000_000;

const month = z.string().refine(isIsoMonth, 'Use YYYY-MM').describe('Business month, YYYY-MM');
const money = z.int().describe('Whole cents, CAD');
const rateCents = z.int().min(0).max(MAX_CENTS);
const ref = z.object({ id, name: z.string() });

const card = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('agent'), agentId: id }),
    z.object({ kind: z.literal('dealer_tier'), tier: z.int().min(1).max(10) }),
  ])
  .describe("An agent's rate card, or a dealer tier's");

/** "agent:<id>" or "tier:<n>", for query strings. */
const cardKey = z
  .string()
  .regex(/^(agent:[0-9a-f-]{36}|tier:([1-9]|10))$/, 'Use "agent:<agent id>" or "tier:<number>"');

const entrySchema = z.object({
  id,
  productId: id,
  sourceId: id.nullable().describe('null: any source'),
  amountCents: rateCents.nullable().describe('null: the rate is cleared from this date'),
  effectiveFrom: dateOnly,
  reason: z.string().nullable(),
  createdBy: z.string(),
  createdAt: timestamp,
});

const multiplierSchema = z.object({
  id,
  version,
  agent: ref,
  month,
  source: ref.nullable().describe('null: every source'),
  basisPoints: z.int().describe(`${UNIT_MULTIPLIER} is ×1, ${UNIT_MULTIPLIER * 2} is ×2`),
  note: z.string().nullable(),
});

const lineSchema = z.object({
  id,
  layer: z.enum(COMMISSION_LAYERS),
  kind: z.enum(COMMISSION_LINE_KINDS),
  month: month.describe('The month the line counts in'),
  earnedMonth: month.describe(
    'The install month it was earned for; later than "month" never, earlier when that month was closed',
  ),
  order: z.object({ id, orderNumber: z.string().nullable(), customerName: z.string() }).nullable(),
  agent: ref,
  source: ref.nullable(),
  product: ref.nullable(),
  rateProduct: ref.nullable().describe('The product whose rate was used, for same-as products'),
  quantity: z.int().nullable(),
  tier: z.int().nullable(),
  rateCents: money.nullable(),
  basisPoints: z.int().nullable(),
  rateMissing: z.boolean(),
  amountCents: money.describe('Signed: void and clawback lines are negative'),
  reversesLineId: id.nullable(),
  reversed: z.boolean().describe('A void or clawback line reverses this line'),
  reason: z.string().nullable(),
  createdAt: timestamp,
});

const figures = {
  dealerCents: money.describe('Dealer commission: every dealer line of the month'),
  agentCents: money.describe('Agent payout: every agent line of the month'),
  keptCents: money.describe('Dealer commission minus agent payout'),
  clawbackCents: money.describe('Clawbacks of both layers in the month, negative'),
};

const payoutSchema = z.object({
  id,
  version,
  owedCents: money.describe(
    'What the agent lines of the month added up to when it was marked paid',
  ),
  paidCents: money,
  paidOn: dateOnly,
  method: z.string().nullable(),
  reference: z.string().nullable(),
  note: z.string().nullable(),
  createdBy: z.string(),
  createdAt: timestamp,
});

const productTotal = z.object({
  product: ref,
  units: z.int().describe('Units earned, net of voids and clawbacks'),
  amountCents: money,
});

const changeSchema = z.object({
  order: z.object({ id, orderNumber: z.string().nullable(), customerName: z.string() }),
  layer: z.enum(COMMISSION_LAYERS),
  product: ref,
  agent: ref,
  beforeCents: money.nullable().describe('null: the line is new'),
  afterCents: money.nullable().describe('null: the line is voided'),
  rateMissing: z.boolean().describe('The new line has no rate'),
});

const manualLine = z.object({
  lineId: id,
  product: z.object({ id, name: z.string() }),
  quantity: z.int(),
  detail: z.string().nullable().describe('The plan the line is for'),
  agentAmountCents: money.nullable(),
  dealerAmountCents: money.nullable(),
});

export const commission = {
  settings: endpoint({
    method: 'GET',
    path: '/commission/settings',
    tag,
    summary: "How each product's rate is found, and which agents earn pay",
    permission: 'commission.rates',
    response: z.object({
      products: z.array(
        z.object({
          id,
          version,
          name: z.string(),
          active: z.boolean(),
          mode: z.enum(COMMISSION_MODES),
          refProductId: id.nullable(),
          flatAmountCents: money.nullable(),
        }),
      ),
      agents: z.array(
        z.object({ id, version, name: z.string(), active: z.boolean(), earnsPayout: z.boolean() }),
      ),
    }),
  }),
  setProductMode: endpoint({
    method: 'PATCH',
    path: '/commission/products/:id',
    tag,
    summary: "Set how a product's commission rate is found",
    notes: [
      'own_rate: the product\'s own rate on each card. same_as_product: the rate of "refProductId", which must use its own rate. flat: the card\'s rate for this product, else "flatAmountCents". manual: no rate; the agent and dealer amounts are typed on each order line (PUT /commission/orders/:id/lines/:lineId), for products without a fixed value such as mobile plans.',
      'Written lines keep their amounts until their month is recalculated.',
    ],
    permission: 'commission.rates',
    params: idParams,
    ifMatch: true,
    body: z
      .object({
        mode: z.enum(COMMISSION_MODES),
        refProductId: id.nullable().default(null),
        flatAmountCents: rateCents.nullable().default(null),
      })
      .refine((body) => (body.mode === 'same_as_product') === (body.refProductId !== null), {
        message: 'Name the product to copy the rate from, only for same_as_product',
        path: ['refProductId'],
      }),
    response: z.object({ id, version }),
    errors: ['not_found', 'version_conflict', 'invalid_reference'],
  }),
  manualLines: endpoint({
    method: 'GET',
    path: '/commission/orders/:id/lines',
    tag,
    summary: "An order's lines whose commission amounts are typed by hand",
    notes: [
      'Only lines of products in mode "manual". An amount not typed yet earns $0 and is flagged as rate not set.',
    ],
    permission: 'commission.rates',
    params: idParams,
    response: z.object({
      orderVersion: version.describe('Send it as If-Match to change an amount'),
      items: z.array(manualLine),
    }),
    errors: ['not_found'],
  }),
  setManualLine: endpoint({
    method: 'PUT',
    path: '/commission/orders/:id/lines/:lineId',
    tag,
    summary: 'Type the agent and dealer amounts of a manual order line',
    notes: [
      'Business rule commission.manualAmounts says whether an amount is for the whole line (default) or per unit, and whether the month\u2019s multiplier applies to the agent amount (default: it does).',
      "If-Match takes the order's version. The worker then replaces the line's commission: in an open month the old line is voided, in a closed one it is taken back in the current month.",
      'null clears an amount: the line earns $0 again, flagged as rate not set.',
    ],
    permission: 'commission.rates',
    params: z.object({ id, lineId: id }),
    ifMatch: true,
    body: z.object({
      agentAmountCents: rateCents.nullable(),
      dealerAmountCents: rateCents.nullable(),
    }),
    response: z.object({ orderVersion: version, item: manualLine }),
    errors: ['not_found', 'version_conflict', 'not_manual_line'],
  }),
  setAgentPayout: endpoint({
    method: 'PATCH',
    path: '/commission/agents/:id',
    tag,
    summary: 'Set whether an agent earns pay',
    notes: [
      "false for the dealer's own agent (KM): its installs still count for the dealer's commission and tier.",
      'Applies to lines written from now on; recalculate a month to apply it there.',
    ],
    permission: 'commission.rates',
    params: idParams,
    ifMatch: true,
    body: z.object({ earnsPayout: z.boolean() }),
    response: z.object({ id, version }),
    errors: ['not_found', 'version_conflict'],
  }),
  rateCard: endpoint({
    method: 'GET',
    path: '/rate-cards/entries',
    tag,
    summary: 'Every rate on one rate card, with its history',
    notes: [
      'A rate is in force from its date until the next one for the same product and source. The source rate wins over the any-source rate.',
      'Dealer tier cards need "commission.view_dealer".',
    ],
    permission: 'commission.rates',
    query: z.object({ card: cardKey }),
    response: z.object({ items: z.array(entrySchema) }),
  }),
  setRates: endpoint({
    method: 'POST',
    path: '/rate-cards/entries',
    tag,
    summary: 'Set rates on a rate card from a date',
    notes: [
      'Rates are never edited: each one is a new version from its date. null clears a rate from that date.',
      'Lines already written keep their rate. A month picks up new rates only when it is recalculated (POST /commission/months/:month/recalculate).',
      'A rate with the same card, product, source and date as an existing one is refused with "already_exists".',
    ],
    permission: 'commission.rates',
    body: z.object({
      card,
      effectiveFrom: dateOnly,
      reason: text(1000),
      rates: z
        .array(
          z.object({
            productId: id,
            sourceId: id.nullable(),
            amountCents: rateCents.nullable(),
          }),
        )
        .min(1)
        .max(500),
    }),
    status: 201,
    response: z.object({ created: z.int() }),
    errors: ['already_exists', 'invalid_reference'],
    example: {
      body: {
        card: { kind: 'dealer_tier', tier: 1 },
        effectiveFrom: '2027-01-01',
        reason: 'Inspire rate sheet, January 2027',
        rates: [
          { productId: '01900000-0000-7000-8000-000000000001', sourceId: null, amountCents: 20000 },
        ],
      },
    },
  }),
  multipliers: endpoint({
    method: 'GET',
    path: '/multipliers',
    tag,
    summary: 'The agent multipliers of a month',
    permission: 'commission.rates',
    query: z.object({ month }),
    response: z.object({ items: z.array(multiplierSchema) }),
  }),
  createMultiplier: endpoint({
    method: 'POST',
    path: '/multipliers',
    tag,
    summary: "Multiply an agent's pay for a month",
    notes: [
      'Applies to agent lines only, for every source or one. A source multiplier wins over the all-sources one.',
      "The month's agent lines are repriced by the worker within a minute.",
    ],
    permission: 'commission.rates',
    body: z.object({
      agentId: id,
      month,
      sourceId: id.nullable(),
      basisPoints: z
        .int()
        .min(1)
        .max(10 * UNIT_MULTIPLIER),
      note: text(1000).nullish(),
    }),
    status: 201,
    response: multiplierSchema,
    errors: ['already_exists', 'invalid_reference', 'commission_month_closed'],
  }),
  updateMultiplier: endpoint({
    method: 'PATCH',
    path: '/multipliers/:id',
    tag,
    summary: 'Change or remove a multiplier',
    permission: 'commission.rates',
    params: idParams,
    ifMatch: true,
    body: z
      .object({
        basisPoints: z
          .int()
          .min(1)
          .max(10 * UNIT_MULTIPLIER),
        note: text(1000).nullable(),
        removed: z.literal(true),
      })
      .partial(),
    response: multiplierSchema,
    errors: ['not_found', 'version_conflict', 'commission_month_closed'],
  }),
  month: endpoint({
    method: 'GET',
    path: '/commission/months/:month',
    tag,
    summary: "A month's dealer commission, agent payouts and what the dealer keeps",
    notes: [
      'An order counts in its install month. The tier is provisional while the month is open.',
      '"installCount" is what the tier counts, in the unit set in the business rules.',
    ],
    permission: 'commission.view_dealer',
    params: z.object({ month }),
    response: z.object({
      month,
      status: z.enum(['open', 'closed']),
      tier: z.int(),
      tierIsFinal: z.boolean(),
      nextTierAt: z
        .int()
        .nullable()
        .describe(
          'The install count the next tier starts at; null at the top tier or once the tier is final',
        ),
      installCount: z.int(),
      rateMissingLines: z.int().describe('Lines of the month written without a rate'),
      ...figures,
      agents: z.array(
        z.object({
          agent: ref,
          inactive: z
            .boolean()
            .describe('The agent is deactivated or removed; shown as "(inactive)"'),
          earnsPayout: z.boolean(),
          orders: z.int(),
          dealerCents: money,
          agentCents: money,
          rateMissingLines: z.int(),
        }),
      ),
    }),
  }),
  lines: endpoint({
    method: 'GET',
    path: '/commission/lines',
    tag,
    summary: 'Commission lines, newest first',
    notes: [
      'Dealer lines need "commission.view_dealer". Agent lines of other agents need "payouts.view"; an agent\'s login sees its own agent lines only.',
    ],
    permission: 'commission.view_own',
    query: pageQuery.extend({
      layer: z.enum(COMMISSION_LAYERS),
      month: month.optional(),
      agentId: id.optional(),
      orderId: id.optional(),
      rateMissing: queryFlag.optional(),
    }),
    response: page(lineSchema),
  }),
  recalculate: endpoint({
    method: 'POST',
    path: '/commission/months/:month/recalculate',
    tag,
    summary: 'Reprice a month at the rates in force now',
    notes: [
      'Without "confirm", nothing changes: the answer lists every line that would change and a "checksum".',
      'With "confirm" set to that checksum, the changes are written as void and new lines, and audited. If anything changed since the preview, the answer is "version_conflict": preview again.',
      'Includes installs from before the commission start date, so a past month can be brought in once its rates are entered.',
    ],
    permission: 'commission.rates',
    params: z.object({ month }),
    body: z.object({ confirm: z.string().length(64).optional() }),
    response: z.object({
      month,
      checksum: z.string(),
      applied: z.boolean(),
      beforeCents: z.object({ dealer: money, agent: money }),
      afterCents: z.object({ dealer: money, agent: money }),
      changes: z.array(changeSchema),
    }),
    errors: ['version_conflict', 'commission_month_closed'],
  }),
  closeMonth: endpoint({
    method: 'POST',
    path: '/commission/months/:month/close',
    tag,
    summary: 'Close a month: freeze its tier and lock its lines',
    notes: [
      'Brings every order of the month up to date first, then freezes the tier at its current value.',
      'Afterwards a change to an order of the month is written as a clawback, or a new line, in the first open month from today.',
      'Any month may be closed, including the current one (owner decision of 2026-12-21).',
    ],
    permission: 'commission.rates',
    params: z.object({ month }),
    body: z.object({ reason: text(1000).nullish() }),
    response: z.object({ month, status: z.literal('closed'), finalTier: z.int() }),
    errors: ['commission_month_closed', 'version_conflict'],
  }),
  reopenMonth: endpoint({
    method: 'POST',
    path: '/commission/months/:month/reopen',
    tag,
    summary: 'Reopen a closed month',
    notes: [
      'Refused with "commission_month_paid" while any agent payout of the month is marked paid.',
      'The tier is no longer frozen: it follows the install count again.',
    ],
    permission: 'commission.rates',
    params: z.object({ month }),
    body: z.object({ reason: text(1000) }),
    response: z.object({ month, status: z.literal('open') }),
    errors: ['commission_month_paid', 'version_conflict'],
  }),
  payouts: endpoint({
    method: 'GET',
    path: '/commission/months/:month/payouts',
    tag,
    summary: 'What each agent is owed for a month, and what was paid',
    notes: [
      '"owedCents" is the sum of the agent lines that count in the month now. "varianceCents" is owed minus paid.',
      'Agents of other users need "payouts.view"; an agent\'s login sees its own row only.',
    ],
    permission: 'commission.view_own',
    params: z.object({ month }),
    response: z.object({
      month,
      status: z.enum(['open', 'closed']),
      items: z.array(
        z.object({
          agent: ref,
          inactive: z
            .boolean()
            .describe('The agent is deactivated or removed; shown as "(inactive)"'),
          owedCents: money,
          products: z.array(productTotal),
          payout: payoutSchema.nullable(),
          varianceCents: money.nullable().describe('null until a payout is marked'),
        }),
      ),
    }),
  }),
  markPaid: endpoint({
    method: 'POST',
    path: '/commission/payouts',
    tag,
    summary: "Mark an agent's month paid",
    notes: [
      'The month must be closed. One payout per agent and month: unmark it to correct it.',
      "Stores a snapshot of the month's agent lines. The paid amount counts as a payment in the agent's balance, in the month it was paid.",
      'The amount paid may differ from what is owed; the difference shows as the variance.',
    ],
    permission: 'commission.pay',
    idempotent: true,
    body: z.object({
      agentId: id,
      month,
      paidCents: z.int().min(0).max(MAX_CENTS),
      paidOn: dateOnly,
      method: text(100).nullish(),
      reference: text(200).nullish(),
      note: text(1000).nullish(),
    }),
    status: 201,
    response: payoutSchema,
    errors: [
      'commission_month_open',
      'already_exists',
      'invalid_reference',
      'idempotency_key_reused',
    ],
    example: {
      body: {
        agentId: '01900000-0000-7000-8000-000000000001',
        month: '2026-11',
        paidCents: 125000,
        paidOn: '2026-12-05',
        method: 'e-transfer',
      },
    },
  }),
  unmarkPaid: endpoint({
    method: 'PATCH',
    path: '/commission/payouts/:id',
    tag,
    summary: 'Unmark a payout',
    notes: ['The payout is kept with the reason; the month can then be paid again or reopened.'],
    permission: 'commission.pay',
    params: idParams,
    ifMatch: true,
    body: z.object({ reason: text(1000) }),
    response: z.object({ id, version }),
    errors: ['not_found', 'version_conflict'],
  }),
  dealerReport: endpoint({
    method: 'GET',
    path: '/commission/reports/dealer',
    tag,
    summary: 'Dealer P&L by month: dealer commission, agent payouts, kept and tier',
    permission: 'commission.view_dealer',
    query: z.object({ from: month, to: month }).refine(({ from, to }) => from <= to, {
      message: '"from" must not be after "to"',
      path: ['from'],
    }),
    response: z.object({
      items: z.array(
        z.object({
          month,
          status: z.enum(['open', 'closed']),
          tier: z.int(),
          tierIsFinal: z.boolean(),
          installCount: z.int(),
          rateMissingLines: z.int(),
          ...figures,
          paidCents: money.describe('Agent payouts marked paid for the month'),
        }),
      ),
    }),
  }),
  agentReport: endpoint({
    method: 'GET',
    path: '/commission/reports/agents.csv',
    tag,
    summary: 'Monthly agent commission report as CSV',
    notes: [
      'One row per agent and product, then a total per agent with what was owed, paid and the variance.',
      'Covers every agent, so it needs "payouts.view" as well as "reports.export". Each download is audited.',
    ],
    permission: 'payouts.view',
    query: z.object({ month }),
    response: 'csv',
    errors: ['forbidden'],
    rateLimit: 10,
  }),
};
