import {
  COMMISSION_STATUSES,
  isIsoMonth,
  SERVICE_STATUSES,
  type StatementField,
} from '@crm/domain';
import { z } from 'zod';
import { dateOnly, id, idParams, page, pageQuery, timestamp, version } from './common.js';
import { endpoint } from './endpoint.js';

const tag = 'reconciliation';

/** The provider a statement is for unless it says otherwise. */
export const DEFAULT_PROVIDER = 'rogers';

/** The most rows one statement may hold, counting the rows above the table. */
export const MAX_STATEMENT_ROWS = 5000;
/** The most columns read from a statement; later columns are left out. */
export const MAX_STATEMENT_COLUMNS = 50;
/** The longest cell kept; a longer one is cut. */
export const MAX_STATEMENT_CELL = 500;
/** The largest statement file accepted. */
export const MAX_STATEMENT_BYTES = 10 * 1024 * 1024;

const month = z.string().refine(isIsoMonth, 'Use YYYY-MM').describe('Business month, YYYY-MM');
const sender = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(100)
  .describe('Who sent the file, such as "inspire". The column mapping is remembered per sender.');
const provider = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_-]{1,50}$/, 'Use letters, digits, - or _')
  .default(DEFAULT_PROVIDER)
  .describe('The provider the statement pays for; only its orders are matched');
const column = z
  .int()
  .min(0)
  .max(MAX_STATEMENT_COLUMNS - 1)
  .describe('0-based column index');

const mappingShape = z.object({
  account: column.optional(),
  orderNumber: column.optional(),
  name: column.optional(),
  phone: column.optional(),
  product: column.optional(),
  amount: column.optional(),
  memo: column.optional(),
} satisfies Record<StatementField, z.ZodOptional<typeof column>>);

export const statementMapping = mappingShape
  .extend({ amount: column })
  .refine(
    (value) =>
      value.account !== undefined || value.orderNumber !== undefined || value.phone !== undefined,
    { path: ['account'], message: 'Map an account, order number or phone column' },
  )
  .refine(
    (value) => {
      const used = Object.values(value).filter((index) => index !== undefined);
      return new Set(used).size === used.length;
    },
    { path: ['amount'], message: 'Use each column for one field only' },
  );

export const STATEMENT_IMPORT_STATUSES = ['mapping', 'previewed', 'applied'] as const;
export const STATEMENT_MATCHES = ['account', 'order_number', 'phone', 'manual', 'none'] as const;
/** green: matched on an account or order number; amber: on a phone or by hand; red: no order. */
export const STATEMENT_HIGHLIGHTS = ['green', 'amber', 'red', 'ignored'] as const;
export const STATEMENT_REVIEW_REASONS = [
  'not_installed',
  'never_paid',
  'cancelled_by_provider',
  'zero_no_reason',
  'not_allowed',
] as const;

const orderRef = z.object({
  id,
  orderNumber: z.string().nullable(),
  accountNumber: z.string().nullable(),
  customerName: z.string(),
  installDate: dateOnly.nullable(),
  serviceStatus: z.enum(SERVICE_STATUSES),
  commissionStatus: z.enum(COMMISSION_STATUSES),
});

const counts = z.object({
  rows: z.int().describe('Rows below the header row that hold anything'),
  green: z.int(),
  amber: z.int(),
  red: z.int(),
  ignored: z
    .int()
    .describe('Rows not read as a payment: no amount, or a totals line such as "Total"'),
});

const importSummary = z.object({
  id,
  version,
  sender: z.string(),
  provider: z.string(),
  month,
  fileName: z.string(),
  status: z.enum(STATEMENT_IMPORT_STATUSES),
  counts,
  createdAt: timestamp,
  appliedAt: timestamp.nullable(),
  purgedAt: timestamp
    .nullable()
    .describe("When retention blanked the rows' cells and removed the file; amounts stay"),
});

const planChange = z.object({
  order: orderRef,
  to: z.enum(COMMISSION_STATUSES),
  netCents: z.int().describe('The sum of the lines for the order'),
  expectedCents: z
    .int()
    .nullable()
    .describe('Dealer commission the CRM expected; null when it has none'),
  variance: z.boolean().describe('Paid and expected differ by more than the tolerance'),
});
const planReview = z.object({
  order: orderRef,
  reason: z.enum(STATEMENT_REVIEW_REASONS),
  netCents: z.int(),
});
const planMissing = z.object({ order: orderRef, willMarkMissing: z.boolean() });

const planSummary = z.object({
  paid: z.int().describe('Orders the statement marks paid'),
  clawedBack: z.int().describe('Orders the statement marks clawed back'),
  variances: z.int().describe('Payments that differ from the expected amount'),
  reviews: z.int().describe('Orders a person decides on; not changed'),
  unchanged: z.int().describe('Matched orders already where the statement puts them'),
  missing: z.int().describe('Orders installed in the month that no row matched'),
  markMissing: z.int().describe('Of those, orders whose commission becomes missing'),
  zeroLines: z.int().describe('Rows with an amount of $0'),
});

const importDetail = importSummary.extend({
  headerRow: z.int().describe('0-based row index of the column names'),
  header: z.array(z.string()),
  preview: z.array(z.array(z.string())).describe('The first rows below the header'),
  mapping: mappingShape.nullable().describe('The mapping in use; null until it is set'),
  suggestedMapping: mappingShape.describe('The mapping saved for the sender, or one guessed'),
  plan: planSummary
    .nullable()
    .describe('How many orders each part of the plan holds; null until the columns are mapped'),
});

const statementRow = z.object({
  id,
  version,
  rowNumber: z.int().describe('The row in the sheet, counting from 1'),
  cells: z.array(z.string()),
  match: z.enum(STATEMENT_MATCHES),
  highlight: z.enum(STATEMENT_HIGHLIGHTS),
  amountCents: z.int().nullable(),
  order: orderRef.nullable(),
});

const importParams = z.object({ id, rowId: id });

export const reconciliation = {
  providers: endpoint({
    method: 'GET',
    path: '/reconciliation/providers',
    tag,
    permission: 'commission.reconcile',
    summary: 'The providers a statement can be for',
    notes: ['Every provider an order is booked with, and "rogers", in alphabetical order.'],
    response: z.object({ items: z.array(z.string()) }),
  }),
  upload: endpoint({
    method: 'POST',
    path: '/reconciliation/imports',
    tag,
    permission: 'commission.reconcile',
    summary: "Upload the provider's commission statement for a month",
    notes: [
      'An .xlsx workbook (its first sheet) or a .csv file, up to 10 MB and 5,000 rows. The file is kept.',
      'The row with the column names is found by itself; statements often start with a title. The mapping saved for the sender is offered first, otherwise one guessed from the column names.',
      'An order number Excel stored as a number has lost its leading zeros; in the order number column, 10 to 12 digits are read as a 13-digit order number.',
      'Nothing changes on any order until the import is applied. The same file for the same sender, provider and month is refused while the earlier upload exists.',
    ],
    query: z.object({ month, sender, provider }),
    upload: true,
    status: 201,
    response: importDetail,
    errors: ['invalid_file', 'file_too_large', 'import_already_uploaded'],
    rateLimit: 20,
  }),
  list: endpoint({
    method: 'GET',
    path: '/reconciliation/imports',
    tag,
    permission: 'commission.reconcile',
    summary: 'List uploaded statements, newest first',
    query: pageQuery.extend({ month: month.optional() }),
    response: page(importSummary),
  }),
  get: endpoint({
    method: 'GET',
    path: '/reconciliation/imports/:id',
    tag,
    permission: 'commission.reconcile',
    summary: 'A statement with what applying it would do',
    notes: [
      'The plan groups the matched rows per order: a positive sum marks the commission paid, a negative one clawed back. A sum of $0 reads the memo against the keyword lists in Business rules (reconciliation); a cancelled order, or a $0 line with no known word, is listed for review and never changed.',
      "An order of the statement's provider installed in the month that no row of this or another statement for the month matches is listed as missing; one whose commission is expected becomes missing when the import is applied.",
      'Once applied, the plan shows what the import did then; it is not worked out again.',
      'plan holds counts only; read its orders with the plan/changes, plan/reviews and plan/missing lists.',
      'A totals line (a row that names no account, order number or phone, with a cell such as "Total" or "Grand total") is not read as a payment and counts as ignored.',
    ],
    params: idParams,
    response: importDetail,
    errors: ['not_found'],
  }),
  setMapping: endpoint({
    method: 'PUT',
    path: '/reconciliation/imports/:id/mapping',
    tag,
    permission: 'commission.reconcile',
    summary: 'Say which column holds which field, then match the rows',
    notes: [
      'The mapping is saved for the sender and offered for its next file.',
      'Rows are matched on the account number, then the order number, then the phone number. When more than one order fits, the one installed in the month wins; otherwise the row is left for a person. Rows matched by hand stay matched.',
    ],
    params: idParams,
    ifMatch: true,
    body: z.object({
      headerRow: z
        .int()
        .min(0)
        .max(MAX_STATEMENT_ROWS - 1),
      mapping: statementMapping,
    }),
    response: importDetail,
    errors: ['not_found', 'version_conflict', 'statement_applied', 'already_purged'],
    example: {
      body: { headerRow: 2, mapping: { account: 0, name: 1, amount: 4, memo: 5 } },
    },
  }),
  rows: endpoint({
    method: 'GET',
    path: '/reconciliation/imports/:id/rows',
    tag,
    permission: 'commission.reconcile',
    summary: 'The rows of a statement with their match',
    notes: ['Rows above the header row are left out.'],
    params: idParams,
    query: pageQuery.extend({ highlight: z.enum(STATEMENT_HIGHLIGHTS).optional() }),
    response: page(statementRow),
    errors: ['not_found', 'statement_not_mapped'],
  }),
  planChanges: endpoint({
    method: 'GET',
    path: '/reconciliation/imports/:id/plan/changes',
    tag,
    permission: 'commission.reconcile',
    summary: 'The orders applying the statement changes, a page at a time',
    notes: [
      'Worked out again on every request until the statement is applied, then read from what applying did. Ordered by order id, so a page stays where it is.',
    ],
    params: idParams,
    query: pageQuery,
    response: page(planChange),
    errors: ['not_found', 'statement_not_mapped'],
  }),
  planReviews: endpoint({
    method: 'GET',
    path: '/reconciliation/imports/:id/plan/reviews',
    tag,
    permission: 'commission.reconcile',
    summary: 'The orders a person decides on, a page at a time',
    notes: ['Not changed by applying. Ordered by order id.'],
    params: idParams,
    query: pageQuery,
    response: page(planReview),
    errors: ['not_found', 'statement_not_mapped'],
  }),
  planMissing: endpoint({
    method: 'GET',
    path: '/reconciliation/imports/:id/plan/missing',
    tag,
    permission: 'commission.reconcile',
    summary: 'The orders installed in the month that no row matched, a page at a time',
    notes: [
      'Ordered by order id. willMarkMissing says whether applying marks the commission missing.',
    ],
    params: idParams,
    query: pageQuery,
    response: page(planMissing),
    errors: ['not_found', 'statement_not_mapped'],
  }),
  matchRow: endpoint({
    method: 'PATCH',
    path: '/reconciliation/imports/:id/rows/:rowId',
    tag,
    permission: 'commission.reconcile',
    summary: 'Match a row to an order by hand, or clear its match',
    params: importParams,
    ifMatch: true,
    body: z.object({ orderId: id.nullable() }),
    response: statementRow,
    errors: [
      'not_found',
      'version_conflict',
      'invalid_reference',
      'statement_applied',
      'statement_not_mapped',
      'already_purged',
    ],
  }),
  apply: endpoint({
    method: 'POST',
    path: '/reconciliation/imports/:id/apply',
    tag,
    permission: 'commission.reconcile',
    summary: 'Apply the plan to the orders, in one step',
    notes: [
      'Only a step the commission state machine allows directly is taken; an order in another status is listed for review. Each change is a commission event from the import, with the amount, the month as pay period and "reconciliation:<id>" as reference. Orders in "reviews" are not touched.',
      'Every change is made in one transaction, or none is. Applying again answers with the result of the first apply; another statement for the same month changes nothing already done.',
    ],
    params: idParams,
    ifMatch: true,
    idempotent: true,
    response: importSummary.describe('Read the result with GET /reconciliation/imports/:id'),
    errors: ['not_found', 'version_conflict', 'statement_not_mapped', 'already_purged'],
  }),
  missingReport: endpoint({
    method: 'GET',
    path: '/reconciliation/imports/:id/missing.xlsx',
    tag,
    permission: 'commission.reconcile',
    summary: 'Download the Missing Sales report as an Excel workbook',
    notes: [
      'Sheet "Missing sales": orders installed in the month that the statement does not pay. Sheet "$0 lines": every row with an amount of $0 and its memo. Sheet "Review": orders a person must decide on.',
      'Needs "reports.export" as well. Each download is audited.',
    ],
    params: idParams,
    response: 'file',
    errors: ['not_found', 'statement_not_mapped', 'forbidden'],
    rateLimit: 10,
  }),
};
