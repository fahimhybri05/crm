import { daysBetween, IMPORT_FIELDS, isIsoMonth, ORDER_TYPES } from '@crm/domain';
import { z } from 'zod';
import {
  cents,
  commissionStatus,
  dateOnly,
  id,
  idParams,
  page,
  pageQuery,
  serviceStatus,
  text,
  timestamp,
  version,
} from './common.js';
import { endpoint } from './endpoint.js';
import { orderFilters } from './orders.js';

/** Columns of the orders CSV, in their default order, with their headings. */
export const ORDER_EXPORT_COLUMNS = {
  orderId: 'Order ID',
  saleDate: 'Sale date',
  installDate: 'Install date',
  customer: 'Customer',
  customerType: 'Customer type',
  orderType: 'Order type',
  accountNumber: 'Account number',
  orderNumber: 'Order number',
  province: 'Province',
  products: 'Products',
  agent: 'Agent',
  source: 'Source',
  status: 'Status',
  serviceStatus: 'Service status',
  commissionStatus: 'Commission status',
  renewal: 'Renewal',
  openExceptions: 'Open exceptions',
} as const;
export type OrderExportColumn = keyof typeof ORDER_EXPORT_COLUMNS;
const ORDER_EXPORT_COLUMN_KEYS = Object.keys(ORDER_EXPORT_COLUMNS) as [
  OrderExportColumn,
  ...OrderExportColumn[],
];

const exceptionStatus = z.enum(['open', 'in_progress', 'resolved', 'ignored']);
const severity = z.enum(['info', 'warning', 'error']);
const exceptionSchema = z.object({
  id,
  version,
  ruleCode: z.string(),
  severity,
  status: exceptionStatus,
  message: z.string(),
  orderId: id.nullable(),
  customerName: z.string().nullable(),
  importId: id.nullable(),
  assignee: z.object({ id, name: z.string() }).nullable(),
  resolution: z.string().nullable(),
  createdAt: timestamp,
});

export const exceptions = {
  list: endpoint({
    method: 'GET',
    path: '/exceptions',
    tag: 'exceptions',
    summary: 'List problems that need a person, newest first',
    permission: 'exceptions.view',
    query: pageQuery.extend({
      status: exceptionStatus.optional().describe('Default: open and in progress'),
      ruleCode: z.string().max(50).optional(),
      severity: severity.optional(),
      orderId: id.optional(),
      assigneeId: id.optional(),
    }),
    response: page(exceptionSchema),
  }),
  summary: endpoint({
    method: 'GET',
    path: '/exceptions/summary',
    tag: 'exceptions',
    summary: 'Count open problems by rule',
    permission: 'exceptions.view',
    response: z.object({
      items: z.array(z.object({ ruleCode: z.string(), message: z.string(), count: z.int() })),
    }),
  }),
  update: endpoint({
    method: 'PATCH',
    path: '/exceptions/:id',
    tag: 'exceptions',
    summary: 'Assign, resolve or ignore a problem',
    notes: [
      'Resolving or ignoring needs a "resolution" text.',
      'A resolved problem opens again if the nightly check still finds it. An ignored one stays closed.',
    ],
    permission: 'exceptions.resolve',
    params: idParams,
    ifMatch: true,
    body: z
      .object({
        status: exceptionStatus,
        assigneeId: id.nullable(),
        resolution: text(2000),
      })
      .partial()
      .refine((e) => !['resolved', 'ignored'].includes(e.status ?? '') || e.resolution, {
        message: 'Explain how it was settled',
        path: ['resolution'],
      }),
    response: exceptionSchema,
    errors: ['not_found', 'invalid_reference'],
  }),
};

const importStatus = z.enum([
  'uploaded',
  'parsed',
  'previewed',
  'committing',
  'committed',
  'failed',
  'rolled_back',
]);
const fileMonth = z
  .string()
  .refine(isIsoMonth, 'Use YYYY-MM')
  .describe('Month the file belongs to, YYYY-MM. A row with a blank sale date gets its first day');
const countRow = z.object({
  month: z.string().nullable().describe('YYYY-MM; null for rows without a usable sale date'),
  status: z.string().describe('Lower case; blank when the cell was empty'),
  source: z.int().describe('Rows of the file'),
  imported: z.int().nullable().describe('Saved orders; null until the import is committed'),
  matches: z.boolean().nullable(),
});
const importSchema = z.object({
  id,
  version,
  fileName: z.string(),
  saleMonth: fileMonth.nullable(),
  status: importStatus.describe(
    'uploaded: being checked. parsed: columns need mapping. previewed: ready to commit.',
  ),
  mapping: z.record(z.string(), z.enum(IMPORT_FIELDS)),
  missingColumns: z.array(z.enum(IMPORT_FIELDS)),
  rowCount: z.int(),
  committedRows: z.int(),
  counts: z.object({
    create: z.int(),
    update: z.int(),
    unchanged: z.int(),
    warnings: z.int(),
    errors: z.int(),
  }),
  usesUnconfirmedPolicy: z.boolean(),
  error: z.string().nullable(),
  createdAt: timestamp,
  committedAt: timestamp.nullable(),
});

export const imports = {
  upload: endpoint({
    method: 'POST',
    path: '/imports',
    tag: 'imports',
    summary: 'Upload a monthly CSV export',
    notes: [
      'The file can have up to 5,000 rows and 10 MB. It must be UTF-8 CSV with a header row.',
      'Rows are stored in the database; the file itself is not kept.',
      'The worker checks the rows in the background. Poll GET /imports/:id until the status is "previewed".',
      'Upload one file a month. The "_all.csv" copy has the same rows in another column order.',
      'Give "saleMonth" for a monthly export, such as a Notion database: the file then needs no sale date column.',
    ],
    permission: 'imports.upload',
    query: z.object({ saleMonth: fileMonth.optional() }),
    upload: true,
    status: 202,
    response: importSchema,
    errors: ['invalid_file', 'file_too_large', 'import_already_uploaded'],
    rateLimit: 10,
  }),
  list: endpoint({
    method: 'GET',
    path: '/imports',
    tag: 'imports',
    summary: 'List imports, newest first',
    permission: 'imports.upload',
    query: pageQuery,
    response: page(importSchema),
  }),
  get: endpoint({
    method: 'GET',
    path: '/imports/:id',
    tag: 'imports',
    summary: 'Read an import and its counts',
    permission: 'imports.upload',
    params: idParams,
    response: importSchema,
    errors: ['not_found'],
  }),
  rows: endpoint({
    method: 'GET',
    path: '/imports/:id/rows',
    tag: 'imports',
    summary: 'Preview the rows of an import',
    permission: 'imports.upload',
    params: idParams,
    query: pageQuery.extend({
      status: z.enum(['valid', 'warning', 'error', 'committed']).optional(),
    }),
    response: page(
      z.object({
        id,
        rowNumber: z.int(),
        status: z.enum(['pending', 'valid', 'warning', 'error', 'committed']),
        action: z.enum(['create', 'update', 'unchanged']).nullable(),
        name: z.string(),
        orderId: id.nullable(),
        issues: z.array(
          z.object({
            code: z.string(),
            severity,
            field: z.string().nullable(),
            message: z.string(),
          }),
        ),
      }),
    ),
    errors: ['not_found'],
  }),
  setMapping: endpoint({
    method: 'PUT',
    path: '/imports/:id/mapping',
    tag: 'imports',
    summary: 'Set which column holds which field, then check again',
    notes: [
      'Allowed while the status is "parsed" or "previewed".',
      'Leave "saleMonth" out to keep the month; send null to remove it.',
    ],
    permission: 'imports.upload',
    params: idParams,
    body: z.object({
      mapping: z.record(z.string(), z.enum(IMPORT_FIELDS)),
      saleMonth: fileMonth.nullable().optional(),
    }),
    status: 202,
    response: importSchema,
    errors: ['not_found', 'import_not_ready'],
    example: { body: { mapping: { Name: 'name', Property: 'payout' } } },
  }),
  commit: endpoint({
    method: 'POST',
    path: '/imports/:id/commit',
    tag: 'imports',
    summary: 'Save the rows as orders',
    notes: [
      'Rows with errors are skipped. Rows with warnings are saved and open an exception.',
      'The worker saves 100 rows at a time and continues after a restart. Poll GET /imports/:id.',
      'Calling it again while it runs, or after it finished, has no further effect.',
      'If "usesUnconfirmedPolicy" is true, only a user with "policies.manage" can continue, by sending "acceptUnconfirmed": true.',
      'A row that matches an existing order updates its status and fills blank fields. It never overwrites a filled field or moves a status backwards.',
      'If the two statuses cannot follow each other, the order keeps its own and an exception opens.',
      'Two rows of one file never match each other. If they share an account, both are saved and an exception opens.',
    ],
    permission: 'imports.run',
    params: idParams,
    body: z.object({ acceptUnconfirmed: z.boolean().default(false) }),
    status: 202,
    response: importSchema,
    errors: ['not_found', 'import_not_ready', 'import_unconfirmed'],
  }),
  rollback: endpoint({
    method: 'POST',
    path: '/imports/:id/rollback',
    tag: 'imports',
    summary: 'Undo a committed import',
    notes: [
      'Possible for 7 days, and only while no user has changed its orders since. An import that stopped halfway can be undone too.',
      'Created orders are soft-deleted. Updated orders return to their earlier status through new history entries.',
      'The same file can be uploaded again afterwards.',
    ],
    permission: 'imports.run',
    params: idParams,
    response: importSchema,
    errors: ['not_found', 'import_not_ready', 'import_changed_since'],
  }),
  report: endpoint({
    method: 'GET',
    path: '/imports/:id/report',
    tag: 'imports',
    summary: 'Read the dry-run report and, once committed, check the counts',
    notes: [
      'Available once the rows are checked. Nothing is saved until the import is committed.',
      '"statuses" counts rows per sale month and status as written. "payouts" counts them per sale month and the commission status their payout maps to; an unknown payout is listed as written.',
      'Once committed, "imported" counts the saved orders the same way, with their current statuses. Every pair must match for a migration to be signed off (spec AT-22).',
      'A row that matched an order already in the CRM counts with that order, which keeps a status that is further along.',
      '"duplicateRows" counts rows sharing an account or order number with another row of the file; "existingMatches" counts rows that match an order already in the CRM.',
      'At most 100 unresolved values are listed. "placeholderCode" is the code a placeholder agent would get.',
    ],
    permission: 'imports.upload',
    params: idParams,
    response: z.object({
      checked: z.boolean().describe('False while the rows are being checked; the lists are empty'),
      committed: z.boolean(),
      rowCount: z.int(),
      errors: z.int(),
      duplicateRows: z.int(),
      existingMatches: z.int(),
      statuses: z.array(countRow),
      payouts: z.array(countRow),
      matches: z
        .boolean()
        .nullable()
        .describe('True when every count matches; null until the import is committed'),
      unresolved: z.array(
        z.object({
          field: z.enum(['agent', 'source', 'status', 'payout', 'products']),
          value: z.string(),
          rows: z.int(),
          placeholderCode: z.string().nullable(),
        }),
      ),
    }),
    errors: ['not_found'],
  }),
  createPlaceholderAgents: endpoint({
    method: 'POST',
    path: '/imports/:id/placeholder-agents',
    tag: 'imports',
    summary: 'Add inactive agents for agent names the file has but the CRM does not',
    notes: [
      'Only names the report lists as unresolved can be added. Each becomes an inactive agent with the code the report shows, and the name as written is kept as its folder alias when it differs.',
      'Inactive agents cannot be chosen for new orders, and a placeholder earns no agent payout until someone changes that. Their imported history keeps them.',
      'Needs "imports.upload" as well. Names that would share one code, or that an agent or alias registered since the check covers, are refused: add them as aliases on the Team page instead.',
      'The import is checked again afterwards; poll GET /imports/:id. Allowed while the status is "previewed" and before any row is saved.',
    ],
    permission: 'reference.manage',
    params: idParams,
    body: z.object({
      names: z
        .array(z.string().trim().min(1).max(191))
        .min(1)
        .max(50)
        .describe('Agent names as the report lists them'),
    }),
    status: 202,
    response: importSchema,
    errors: ['not_found', 'import_not_ready', 'invalid_reference', 'already_exists'],
    example: { body: { names: ['ABED'] } },
  }),
};

const MAX_REPORT_DAYS = 1100;
const rangeFields = {
  from: dateOnly,
  to: dateOnly.describe('Business date, YYYY-MM-DD, at most 1,100 days after "from"'),
  agentId: id.optional(),
  sourceId: id.optional(),
};
const isReportRange = ({ from, to }: { from: string; to: string }): boolean =>
  from <= to && daysBetween(from, to) <= MAX_REPORT_DAYS;
const rangeError = { message: 'Choose a period of 1 to 1,100 days', path: ['to'] };
const range = z.object(rangeFields).refine(isReportRange, rangeError);
const rate = z.number().nullable().describe('0 to 1; null when there is nothing to divide by');
const breakdownRow = z.object({
  name: z.string(),
  inactive: z
    .boolean()
    .describe('The agent, source or product is deactivated or removed; shown as "(inactive)"'),
  orders: z.int(),
  installed: z.int(),
  cancelled: z.int(),
  paid: z.int(),
  missing: z.int(),
  clawedBack: z.int(),
  paidRate: rate,
  cancelRate: rate.describe('Cancelled orders divided by orders sold'),
  clawbackRate: rate.describe(
    'Installed orders whose commission was clawed back, divided by installed orders',
  ),
});
const BREAKDOWN_BY = ['agent', 'source', 'product'] as const;
const LEAD_FUNNEL_BY = ['source', 'service'] as const;
const monthlyRow = z.object({
  month: z.string().describe('Sale month, YYYY-MM'),
  orderType: z.enum(ORDER_TYPES).nullable().describe('Null for orders without a type'),
  orders: z.int(),
  installed: z.int(),
  cancelled: z.int(),
  installRate: rate.describe('Conversion: installed orders divided by orders sold'),
});
const leadFunnelRow = z.object({
  name: z.string(),
  leads: z.int(),
  contacted: z
    .int()
    .describe('Leads now in the working or converted stage; closed leads are not counted'),
  converted: z.int().describe('Leads converted to an order that still exists'),
  contactRate: rate,
  conversionRate: rate.describe('Converted leads divided by leads'),
});
/** The reports a download can hold, as GET /reports/export.csv and .xlsx name them. */
export const REPORT_EXPORTS = [
  'monthly',
  'breakdown',
  'lead-funnel',
  'status-counts',
  'daily',
] as const;
const reportExportQuery = z
  .object({
    report: z.enum(REPORT_EXPORTS),
    ...rangeFields,
    by: z
      .enum([...BREAKDOWN_BY, 'service'])
      .optional()
      .describe('For "breakdown": agent, source or product. For "lead-funnel": source or service'),
  })
  .refine(isReportRange, rangeError)
  .refine(
    ({ report, by }) =>
      report === 'breakdown'
        ? by !== undefined && (BREAKDOWN_BY as readonly string[]).includes(by)
        : report === 'lead-funnel'
          ? by !== undefined && (LEAD_FUNNEL_BY as readonly string[]).includes(by)
          : by === undefined,
    { message: 'Choose what to group by for this report', path: ['by'] },
  );
const reportExportNotes = [
  'The same rows as the report endpoint for the same query, as a table with one heading row.',
  '"lead-funnel" also needs the permission "leads.view". Each download is audited.',
];

const exportOrdersQuery = orderFilters.extend({
  columns: z
    .string()
    .max(1000)
    .transform((value) => value.split(',').map((key) => key.trim()))
    .pipe(z.array(z.enum(ORDER_EXPORT_COLUMN_KEYS)).min(1))
    .optional()
    .describe('Comma-separated column keys, for example "saleDate,customer,status"'),
});
const exportNotes = (format: string) => [
  'Accepts the same filters as GET /orders and returns up to 50,000 rows.',
  '"columns" picks the columns and their order, as comma-separated keys of ORDER_EXPORT_COLUMNS; without it, every column is included.',
  `It does not include phone numbers, email addresses or street addresses. Each download is audited${format}.`,
];

export const reports = {
  summary: endpoint({
    method: 'GET',
    path: '/reports/summary',
    tag: 'reports',
    summary: 'Read the main figures for orders sold in a period',
    notes: [
      'Dates select orders by sale date, and each order counts with its current status.',
      '"installed" includes orders disconnected later. "paidRate" divides paid orders by installed orders.',
      '"previous" holds the same figures for the period of equal length just before.',
    ],
    permission: 'reports.view',
    query: range,
    response: (() => {
      const figures = z.object({
        orders: z.int(),
        installed: z.int(),
        cancelled: z.int(),
        paid: z.int(),
        missing: z.int().describe('Missing or disputed'),
        clawedBack: z.int(),
        installRate: rate,
        paidRate: rate,
        medianDaysToInstall: z.number().nullable(),
        paidAmountCents: cents
          .nullable()
          .describe(
            'Sum of known paid amounts; null without the permission "commission.view_dealer"',
          ),
        paidWithoutAmount: z.int().describe('Paid orders whose amount is unknown'),
      });
      return z.object({ current: figures, previous: figures });
    })(),
  }),
  daily: endpoint({
    method: 'GET',
    path: '/reports/daily',
    tag: 'reports',
    summary: 'Count orders sold and installed for each day',
    permission: 'reports.view',
    query: range,
    response: z.object({
      items: z.array(z.object({ date: dateOnly, sold: z.int(), installed: z.int() })),
    }),
  }),
  missingAging: endpoint({
    method: 'GET',
    path: '/reports/missing-aging',
    tag: 'reports',
    summary: 'Count missing and disputed commission by days since install',
    notes: ['Covers all orders, whatever their sale date.'],
    permission: 'reports.view',
    response: z.object({
      items: z.array(
        z.object({
          bucket: z.enum(['0-30', '31-60', '61-90', '90+', 'no_install_date']),
          missing: z.int(),
          disputed: z.int(),
        }),
      ),
    }),
  }),
  breakdown: endpoint({
    method: 'GET',
    path: '/reports/breakdown',
    tag: 'reports',
    summary: 'Compare agents, sources or products',
    notes: [
      'An order with several products counts once for each product.',
      'Deactivated or removed agents, sources and products keep their rows, marked "inactive".',
    ],
    permission: 'reports.view',
    query: z.object({ ...rangeFields, by: z.enum(BREAKDOWN_BY) }).refine(isReportRange, rangeError),
    response: z.object({ items: z.array(breakdownRow) }),
  }),
  monthly: endpoint({
    method: 'GET',
    path: '/reports/monthly',
    tag: 'reports',
    summary: 'Orders sold, installed and cancelled per sale month and order type',
    notes: [
      'Dates select orders by sale date, and each order counts with its current status.',
      '"installed" includes orders disconnected later. Months without orders are left out.',
    ],
    permission: 'reports.view',
    query: range,
    response: z.object({ items: z.array(monthlyRow) }),
  }),
  leadFunnel: endpoint({
    method: 'GET',
    path: '/reports/lead-funnel',
    tag: 'reports',
    summary: 'Leads, contacted and converted, by source or service',
    notes: [
      'Dates select leads by the business day they arrived. Counted within the leads the user can see.',
      'The source is the campaign source the website recorded (utm_source); leads without one count as "Website" or "Added by hand". The service is the one the lead asked about.',
      'Needs the permission "leads.view" as well. "agentId" and "sourceId" are ignored.',
      'At most 50 rows, largest first; the rest are added up in one row named "Other (n)".',
    ],
    permission: 'reports.view',
    query: z
      .object({ ...rangeFields, by: z.enum(LEAD_FUNNEL_BY) })
      .refine(isReportRange, rangeError),
    response: z.object({ items: z.array(leadFunnelRow) }),
    errors: ['forbidden'],
  }),
  exportReport: endpoint({
    method: 'GET',
    path: '/reports/export.csv',
    tag: 'reports',
    summary: 'Download a report as CSV',
    notes: reportExportNotes,
    permission: 'reports.export',
    query: reportExportQuery,
    response: 'csv',
    errors: ['forbidden'],
    rateLimit: 10,
  }),
  exportReportXlsx: endpoint({
    method: 'GET',
    path: '/reports/export.xlsx',
    tag: 'reports',
    summary: 'Download a report as an Excel workbook',
    notes: [...reportExportNotes, 'One sheet with a frozen heading row and filters.'],
    permission: 'reports.export',
    query: reportExportQuery,
    response: 'file',
    errors: ['forbidden'],
    rateLimit: 10,
  }),
  statusCounts: endpoint({
    method: 'GET',
    path: '/reports/status-counts',
    tag: 'reports',
    summary: 'Count orders by service and commission status',
    permission: 'reports.view',
    query: range,
    response: z.object({
      items: z.array(z.object({ serviceStatus, commissionStatus, count: z.int() })),
    }),
  }),
  exportOrders: endpoint({
    method: 'GET',
    path: '/reports/orders.csv',
    tag: 'reports',
    summary: 'Download orders as CSV',
    notes: exportNotes(''),
    permission: 'reports.export',
    query: exportOrdersQuery,
    response: 'csv',
    rateLimit: 10,
  }),
  exportOrdersXlsx: endpoint({
    method: 'GET',
    path: '/reports/orders.xlsx',
    tag: 'reports',
    summary: 'Download orders as an Excel workbook',
    notes: [
      ...exportNotes(', with the format'),
      'One sheet, "Orders", with a frozen header row and filters. Dates are date cells and "Open exceptions" is a number; every other value is text.',
    ],
    permission: 'reports.export',
    query: exportOrdersQuery,
    response: 'file',
    rateLimit: 10,
  }),
};

export const system = {
  live: endpoint({
    method: 'GET',
    path: '/health/live',
    tag: 'system',
    summary: 'Check that the process runs',
    access: 'public',
    response: z.object({ status: z.literal('ok'), version: z.string() }),
  }),
  ready: endpoint({
    method: 'GET',
    path: '/health/ready',
    tag: 'system',
    summary: 'Check that the database answers',
    notes: ['Returns 500 when the database cannot be reached. Use it for load balancer checks.'],
    access: 'public',
    response: z.object({ status: z.literal('ok') }),
  }),
};
