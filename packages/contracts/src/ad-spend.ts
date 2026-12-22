import { isIsoMonth, MAX_SPEND_CENTS, UNIT_MULTIPLIER } from '@crm/domain';
import { z } from 'zod';
import { id, idParams, text, version } from './common.js';
import { endpoint } from './endpoint.js';

const tag = 'ad-spend';
/** The longest range one report or list covers. */
export const MAX_AD_SPEND_MONTHS = 36;

const month = z.string().refine(isIsoMonth, 'Use YYYY-MM').describe('Business month, YYYY-MM');
const spendCents = z.int().min(0).max(MAX_SPEND_CENTS).describe('Whole cents, CAD');
const ref = z.object({ id, name: z.string() });

const range = z
  .object({ from: month, to: month })
  .refine((value) => value.from <= value.to, {
    path: ['to'],
    message: 'The last month cannot be before the first',
  })
  .refine(
    (value) => {
      const span =
        (Number(value.to.slice(0, 4)) - Number(value.from.slice(0, 4))) * 12 +
        Number(value.to.slice(5)) -
        Number(value.from.slice(5));
      return span < MAX_AD_SPEND_MONTHS;
    },
    { path: ['to'], message: `Pick at most ${MAX_AD_SPEND_MONTHS} months` },
  );

const adSpendSchema = z.object({
  id,
  version,
  source: ref,
  month,
  amountCents: spendCents,
  currency: z.string(),
  note: z.string().nullable(),
});

const importRow = z.object({
  line: z.int().describe('The line in the file, counting the header as line 1'),
  month: month.nullable(),
  source: ref.nullable(),
  amountCents: spendCents.nullable(),
  action: z
    .enum(['create', 'update', 'same'])
    .nullable()
    .describe('What applying does to this row; null when the row has a problem'),
  previousCents: spendCents.nullable().describe('The amount stored now, for "update"'),
  problem: z.string().nullable(),
});

const performanceFigures = {
  spendCents: z.int(),
  sales: z.int().describe('Orders sold in the month from the source, drafts left out'),
  installs: z.int().describe('Orders from the source installed in the month'),
  costPerSaleCents: z
    .int()
    .nullable()
    .describe('Spend divided by sales; null with no sales or no spend'),
  costPerInstallCents: z
    .int()
    .nullable()
    .describe('Spend divided by installs; null with no installs or no spend'),
};

export const adSpend = {
  list: endpoint({
    method: 'GET',
    path: '/ad-spend',
    tag,
    permission: 'ad_spend.view',
    summary: 'Ad spend per source and month',
    query: range,
    response: z.object({ items: z.array(adSpendSchema) }),
  }),
  create: endpoint({
    method: 'POST',
    path: '/ad-spend',
    tag,
    permission: 'ad_spend.manage',
    summary: 'Record what was spent on ads for a source in a month',
    notes: ['One amount per source and month. Change it with PATCH.'],
    body: z.object({ sourceId: id, month, amountCents: spendCents, note: text(1000).nullish() }),
    status: 201,
    response: adSpendSchema,
    errors: ['already_exists', 'invalid_reference'],
    example: {
      body: {
        sourceId: '01900000-0000-7000-8000-000000000001',
        month: '2026-11',
        amountCents: 120000,
        note: 'Facebook lead ads',
      },
    },
  }),
  update: endpoint({
    method: 'PATCH',
    path: '/ad-spend/:id',
    tag,
    permission: 'ad_spend.manage',
    summary: 'Change or remove an ad spend amount',
    params: idParams,
    ifMatch: true,
    body: z
      .object({ amountCents: spendCents, note: text(1000).nullable(), removed: z.literal(true) })
      .partial()
      .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change'),
    response: adSpendSchema,
    notes: ['"removed": true takes the amount out of the reports; it is kept in the database.'],
    errors: ['not_found', 'version_conflict'],
  }),
  importCsv: endpoint({
    method: 'POST',
    path: '/ad-spend/import',
    tag,
    permission: 'ad_spend.manage',
    summary: 'Read ad spend from a CSV file, then apply it',
    notes: [
      'The file needs a month, a source and an amount column, in any order. Header names such as "Reporting month", "Channel" or "Amount spent" are recognised.',
      'A month may read 2026-11, 2026-11-01, Nov 2026 or 11/2026. A source is matched on its code or name, ignoring case. Amounts are in dollars, such as 1,200.50.',
      'With "apply": false nothing changes; the answer shows what each row would do. With "apply": true every row is written in one transaction, or nothing is when any row has a problem. Applying the same file again changes nothing.',
    ],
    body: z.object({
      csv: z.string().min(1).max(1_000_000).describe('The file as text, UTF-8'),
      apply: z.boolean(),
    }),
    response: z.object({
      applied: z.boolean(),
      created: z.int(),
      updated: z.int(),
      rows: z.array(importRow),
    }),
    errors: ['invalid_file', 'version_conflict'],
    rateLimit: 20,
    example: { body: { csv: 'month,source,amount\n2026-11,Facebook,1200.00\n', apply: false } },
  }),
  performance: endpoint({
    method: 'GET',
    path: '/reports/ad-performance',
    tag,
    permission: 'ad_spend.view',
    summary: 'Ad spend against sales and installs, per source and month',
    notes: [
      "A month's spend is divided by the orders sold that month from the source, and by the orders from the source installed that month.",
      'Spend belongs to the whole company, so the report needs a user who sees every order.',
    ],
    query: range,
    errors: ['forbidden'],
    response: z.object({
      rows: z.array(z.object({ month, source: ref, ...performanceFigures })),
      sources: z.array(z.object({ source: ref, ...performanceFigures })),
      total: z.object(performanceFigures),
    }),
  }),
  performanceCsv: endpoint({
    method: 'GET',
    path: '/reports/ad-performance.csv',
    tag,
    permission: 'ad_spend.view',
    summary: 'The ad performance report as CSV',
    notes: ['Needs "reports.export" as well. Each download is audited.'],
    query: range,
    response: 'csv',
    errors: ['forbidden'],
    rateLimit: 10,
  }),
};

const suggestion = z.object({
  fromInstalls: z.int(),
  basisPoints: z.int().describe(`${UNIT_MULTIPLIER} is ×1`),
  source: ref.nullable().describe('null: every source'),
  agents: z.array(ref).describe('Agents who earn a payout and have no multiplier for this source'),
});

export const multiplierSuggestions = {
  list: endpoint({
    method: 'GET',
    path: '/commission/months/:month/multiplier-suggestions',
    tag: 'commission-engine',
    permission: 'commission.rates',
    summary: 'Bonus multipliers suggested by the team install count',
    notes: [
      'From the rules in Business rules (commission.multiplierSuggestions). Per source, only the highest install count reached is suggested.',
      'Nothing is applied until a suggestion is confirmed. A closed month has no suggestions.',
    ],
    params: z.object({ month }),
    response: z.object({
      installCount: z.int(),
      items: z.array(suggestion),
      unknownSources: z
        .array(z.string())
        .describe('Source codes in the rules that match no active lead source'),
    }),
  }),
  apply: endpoint({
    method: 'POST',
    path: '/commission/months/:month/multiplier-suggestions',
    tag: 'commission-engine',
    permission: 'commission.rates',
    summary: 'Confirm a suggested multiplier for the agents shown',
    notes: [
      'Creates one multiplier per agent, in one transaction, each audited with the rule it came from and the policy version. The rules in force for the month are used: those of its last day, or of today for the current month.',
      'Sending the same confirmation again creates nothing and answers "created": 0. If the offer changed in the meantime, the answer is "suggestion_changed".',
    ],
    params: z.object({ month }),
    body: z.object({
      fromInstalls: z.int().min(1),
      basisPoints: z.int().min(1),
      sourceId: id.nullable(),
      agentIds: z.array(id).min(1).max(500),
    }),
    status: 201,
    response: z.object({ created: z.int() }),
    errors: ['suggestion_changed', 'commission_month_closed'],
  }),
};
