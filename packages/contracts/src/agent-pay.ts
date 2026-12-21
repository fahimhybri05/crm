import { isIsoMonth, LEDGER_KINDS } from '@crm/domain';
import { z } from 'zod';
import { dateOnly, id, idParams, page, pageQuery, text, timestamp } from './common.js';
import { endpoint } from './endpoint.js';

const tag = 'agent-pay';
const MAX_CENTS = 100_000_000;

const month = z.string().refine(isIsoMonth, 'Use YYYY-MM').describe('Business month, YYYY-MM');
const money = z.int().describe('Whole cents, CAD');
const agentRef = z.object({ id, code: z.string(), displayName: z.string(), active: z.boolean() });

const balances = {
  openingCents: money.describe('Owed to the agent at the start of the month'),
  earnedCents: money.describe('Earned for orders installed this month'),
  clawbackCents: money.describe('Taken back this month, shown as a positive amount'),
  adjustmentCents: money.describe('Signed: positive adds to what the agent is owed'),
  paidCents: money.describe('Paid to the agent this month'),
  closingCents: money.describe('Still owed at the end of the month; negative when overpaid'),
};

const entrySchema = z.object({
  id,
  kind: z.enum(LEDGER_KINDS),
  amountCents: money.describe('Signed, as stored: payments and clawbacks are negative'),
  month,
  occurredOn: dateOnly,
  order: z.object({ id, orderNumber: z.string().nullable(), customerName: z.string() }).nullable(),
  method: z.string().nullable(),
  reference: z.string().nullable(),
  reason: z.string().nullable(),
  detail: z
    .array(
      z.object({
        productCode: z.string(),
        quantity: z.int(),
        rateCents: money,
        amountCents: money,
      }),
    )
    .nullable()
    .describe('For an earned amount: how it was calculated'),
  createdBy: z.string(),
  createdAt: timestamp,
});

export const agentPay = {
  summary: endpoint({
    method: 'GET',
    path: '/agent-pay',
    tag,
    summary: "Each agent's pay for one month",
    notes: [
      'An order earns in the month it was installed, at the rates in force on the install date.',
      'Includes active agents and every agent with an amount in the month or a balance.',
      'Earned and clawback amounts come from the agent commission lines (GET /commission/lines), plus rows recorded before the commission engine.',
      '"rateMissingLines" counts agent lines of the month written without a rate; recalculate the month once the rate is set.',
    ],
    permission: 'payouts.view',
    query: z.object({ month }),
    response: z.object({
      month,
      items: z.array(z.object({ agent: agentRef, earnedOrders: z.int(), ...balances })),
      totals: z.object(balances),
      rateMissingLines: z.int(),
    }),
  }),
  statement: endpoint({
    method: 'GET',
    path: '/agent-pay/agents/:id',
    tag,
    summary: "One agent's pay month by month",
    notes: [
      "At most 36 months. Each month opens with the previous month's closing balance.",
      'A user whose login belongs to an agent can read only that agent.',
    ],
    permission: 'commission.view_own',
    params: idParams,
    query: z.object({ from: month, to: month }).refine(({ from, to }) => from <= to, {
      message: '"from" must not be after "to"',
      path: ['from'],
    }),
    response: z.object({
      agent: agentRef,
      months: z.array(
        z.object({
          month,
          ...balances,
          payout: z
            .object({ paidCents: money, paidOn: dateOnly })
            .nullable()
            .describe("The month's agent payout, once marked paid"),
        }),
      ),
    }),
    errors: ['not_found'],
  }),
  entries: endpoint({
    method: 'GET',
    path: '/agent-pay/agents/:id/entries',
    tag,
    summary: "An agent's pay entries, newest first",
    notes: ['A user whose login belongs to an agent can read only that agent.'],
    permission: 'commission.view_own',
    params: idParams,
    query: pageQuery.extend({ month: month.optional() }),
    response: page(entrySchema),
    errors: ['not_found'],
  }),
  recordPayment: endpoint({
    method: 'POST',
    path: '/agent-pay/agents/:id/payments',
    tag,
    summary: 'Record a payment made to an agent',
    notes: [
      'The payment counts in the month of "paidOn", which cannot be in the future.',
      'Send a new Idempotency-Key for each payment. Repeating a key returns the first payment.',
    ],
    permission: 'commission.pay',
    params: idParams,
    idempotent: true,
    body: z.object({
      amountCents: money.min(1).max(MAX_CENTS).describe('What was paid, as a positive amount'),
      paidOn: dateOnly,
      method: text(50).optional().describe('For example "e-transfer" or "cheque"'),
      reference: text(191).optional(),
      note: text(2000).optional(),
    }),
    status: 201,
    response: entrySchema,
    errors: ['not_found', 'idempotency_key_reused'],
    example: { body: { amountCents: 125000, paidOn: '2027-01-05', method: 'e-transfer' } },
  }),
  addAdjustment: endpoint({
    method: 'POST',
    path: '/agent-pay/agents/:id/adjustments',
    tag,
    summary: "Correct an agent's balance",
    notes: [
      'A positive amount adds to what the agent is owed; a negative one takes away.',
      'Counts in "month", or the current month when it is left out.',
    ],
    permission: 'commission.pay',
    params: idParams,
    idempotent: true,
    body: z.object({
      amountCents: money
        .min(-MAX_CENTS)
        .max(MAX_CENTS)
        .refine((value) => value !== 0, 'Cannot be 0'),
      reason: text(2000),
      month: month.optional(),
      orderId: id.optional(),
    }),
    status: 201,
    response: entrySchema,
    errors: ['not_found', 'invalid_reference', 'idempotency_key_reused'],
  }),
  export: endpoint({
    method: 'GET',
    path: '/agent-pay.csv',
    tag,
    summary: "Download one month's agent pay as CSV",
    notes: [
      'Each download is audited.',
      'Covers every agent, so it needs "payouts.view" as well as "reports.export".',
    ],
    permission: 'payouts.view',
    query: z.object({ month }),
    response: 'csv',
    errors: ['forbidden'],
    rateLimit: 10,
  }),
};
