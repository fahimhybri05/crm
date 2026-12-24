import { z } from 'zod';
import {
  cents,
  commissionStatus,
  dateOnly,
  orderType,
  id,
  idParams,
  named,
  page,
  pageQuery,
  province,
  queryFlag,
  serviceStatus,
  text,
  timestamp,
  version,
} from './common.js';
import { endpoint } from './endpoint.js';
import { orderStatusRef } from './order-statuses.js';

export const customerType = z.enum(['person', 'business']);
const phone = z.string().trim().max(40).describe('Canadian or international; stored as E.164');
const email = z.email().max(191);
const masked = 'Partly hidden. Use POST /customers/:id/reveal for the full value.';

const customerInput = z
  .object({
    type: customerType,
    firstName: text(191).nullish(),
    lastName: text(191).nullish(),
    legalName: text(191).nullish(),
    phone: phone.nullish(),
    email: email.nullish(),
  })
  .refine((c) => (c.type === 'person' ? c.lastName : c.legalName), {
    message: 'A person needs a last name; a business needs a legal name',
    path: ['lastName'],
  });

const addressInput = z.object({
  unit: text(50).nullish(),
  street: text(191),
  city: text(191),
  province,
  postalCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]\d[A-Z] ?\d[A-Z]\d$/, 'Use the format A1A 1A1')
    .transform((value) => `${value.slice(0, 3)} ${value.slice(-3)}`),
});

const customerRef = z.object({ id, name: z.string(), type: customerType });
const orderSummary = z.object({
  id,
  version,
  saleDate: dateOnly,
  installDate: dateOnly.nullable(),
  serviceStatus: serviceStatus.describe("The stage of the order's status"),
  status: orderStatusRef,
  commissionStatus,
  orderType: orderType
    .nullable()
    .describe('null only on orders saved before order types, until the worker infers one'),
  isRenewal: z.boolean(),
  provider: z.string(),
  orderNumber: z.string().nullable(),
  accountNumber: z.string().nullable(),
  province: z.string().nullable(),
  customer: customerRef,
  agent: named,
  source: named,
  products: z.array(named),
  openExceptions: z.int(),
  assignedEmployee: z
    .object({ id, name: z.string() })
    .nullable()
    .describe('The employee who follows the order up'),
});
export const orderDetail = orderSummary.extend({
  refFlag: z.boolean().nullable(),
  attributionRule: z.enum(['folder', 'oasys_login', 'manual']),
  portalLogin: z.string().nullable(),
  relatedOrderId: id.nullable(),
  linkType: z.enum(['renewal', 'add_on']).nullable(),
  leadId: id.nullable().describe('The lead the order was converted from'),
  contact: z.object({
    phone: z.string().nullable().describe(masked),
    email: z.string().nullable().describe(masked),
  }),
  address: z
    .object({
      city: z.string().nullable(),
      province: z.string().nullable(),
      postalCode: z.string().nullable().describe('First three characters only'),
    })
    .nullable(),
  allowedServiceStatuses: z
    .array(serviceStatus)
    .describe(
      'Deprecated: use allowedStatuses. The fixed stage line only; ignores configured steps',
    ),
  allowedStatuses: z
    .array(orderStatusRef.extend({ id, stage: serviceStatus, needsOverride: z.boolean() }))
    .describe('The statuses the order can move to, as configured'),
  allowedCommissionStatuses: z.array(commissionStatus),
  files: z
    .array(z.object({ id, uploadedAt: timestamp }))
    .describe('Agreement PDFs attached to the order. Download with GET /files/:id'),
  lines: z
    .array(
      z.object({
        id,
        product: named,
        quantity: z.int(),
        detail: z.string().nullable().describe('The plan the line is for, such as a mobile plan'),
      }),
    )
    .describe('One per product on the order'),
  createdAt: timestamp,
  updatedAt: timestamp,
});

/** What a new order needs. The agreement review sends the same fields. */
export const orderCreateBody = z
  .object({
    status: z.enum(['draft', 'booked']).default('booked'),
    customerId: id.nullish(),
    customer: customerInput.nullish(),
    address: addressInput.nullish(),
    accountNumber: text(50).nullish(),
    orderNumber: text(50).nullish(),
    orderType: orderType.optional(),
    saleDate: dateOnly,
    installDate: dateOnly
      .nullish()
      .describe('The admin suggests the sale date plus the policy offset for the order type'),
    agentId: id.optional(),
    sourceId: id,
    assignedEmployeeId: id.nullish(),
    attributionRule: z
      .enum(['folder', 'oasys_login'])
      .default('folder')
      .describe('How the agent was found. It becomes "manual" when an admin decides.'),
    portalLogin: text(191).nullish(),
    relatedOrderId: id.nullish(),
    linkType: z.enum(['renewal', 'add_on']).nullish(),
    duplicateReason: text(1000)
      .nullish()
      .describe('Why a second, unlinked order on the same account is saved anyway'),
    lines: z
      .array(
        z.object({
          productId: id,
          quantity: z.int().min(1).max(100).default(1),
          monthlyPriceCents: z.int().min(0).nullish(),
          detail: text(200).nullish().describe('The plan the line is for, such as a mobile plan'),
        }),
      )
      .min(1)
      .max(20),
    note: text(5000).nullish(),
    leadId: id
      .nullish()
      .describe('The lead this order comes from. The lead becomes converted, linked to the order'),
  })
  .refine((o) => Boolean(o.customerId) !== Boolean(o.customer), {
    message: 'Send either customerId or customer',
    path: ['customer'],
  })
  .refine((o) => Boolean(o.relatedOrderId) === Boolean(o.linkType), {
    message: 'relatedOrderId and linkType go together',
    path: ['linkType'],
  })
  .refine((o) => !o.installDate || o.installDate >= o.saleDate, {
    message: 'The install date cannot be before the sale date',
    path: ['installDate'],
  });

export const ORDER_SORTS = [
  '-saleDate',
  'saleDate',
  '-installDate',
  'installDate',
  '-createdAt',
  'createdAt',
] as const;
export const orderSort = z.enum(ORDER_SORTS);
export type OrderSort = z.infer<typeof orderSort>;

export const orderFilters = z.object({
  search: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .optional()
    .describe(
      'Part of a name, account number or order number. Users who may see contact details also find a phone number in any format (at least 4 digits) or an email address (text with "@"), and each order found that way is audited; API tokens never do',
    ),
  saleFrom: dateOnly.optional(),
  saleTo: dateOnly.optional(),
  installFrom: dateOnly.optional(),
  installTo: dateOnly.optional(),
  serviceStatus: serviceStatus.optional(),
  statusId: id.optional(),
  commissionStatus: commissionStatus.optional(),
  orderType: orderType.optional(),
  agentId: id.optional(),
  sourceId: id.optional(),
  assignedEmployeeId: id.optional(),
  productId: id.optional(),
  province: province.optional(),
  hasExceptions: queryFlag.optional(),
});

export const orders = {
  list: endpoint({
    method: 'GET',
    path: '/orders',
    tag: 'orders',
    summary: 'List orders',
    permission: 'orders.view',
    query: pageQuery.extend(orderFilters.shape).extend({
      sort: orderSort
        .default('-saleDate')
        .describe('A minus sign means newest first. Orders without an install date come last'),
    }),
    response: page(orderSummary),
  }),
  get: endpoint({
    method: 'GET',
    path: '/orders/:id',
    tag: 'orders',
    summary: 'Read one order',
    permission: 'orders.view',
    params: idParams,
    response: orderDetail,
    errors: ['not_found'],
  }),
  timeline: endpoint({
    method: 'GET',
    path: '/orders/:id/timeline',
    tag: 'orders',
    summary: 'Read an order’s history, newest first',
    notes: ['Payout entries and amounts appear only with the permission "payouts.view".'],
    permission: 'orders.view',
    params: idParams,
    response: z.object({
      items: z.array(
        z.object({
          id,
          kind: z.enum(['service', 'payout', 'note']),
          at: timestamp,
          recordedAt: timestamp,
          actor: z.string(),
          from: z.string().nullable(),
          to: z.string().nullable(),
          fromName: z
            .string()
            .nullable()
            .describe('Service events: the status name at the time, when one was recorded'),
          toName: z.string().nullable(),
          forced: z.boolean(),
          origin: z.enum(['user', 'system', 'import', 'legacy_import']),
          text: z.string().nullable().describe('Reason or note text'),
          parentId: id
            .nullable()
            .describe('Notes: the note this one answers; null for a note that starts a thread'),
          amountCents: cents.nullable(),
          payPeriod: z.string().nullable(),
          reference: z.string().nullable(),
          legacyValue: z.string().nullable().describe('Original spreadsheet payout text'),
        }),
      ),
    }),
    errors: ['not_found'],
  }),
  create: endpoint({
    method: 'POST',
    path: '/orders',
    tag: 'orders',
    summary: 'Create an order',
    notes: [
      'Send either "customerId" or "customer".',
      'A booked order needs the contact details set in the current policy. A draft does not.',
      'A second order on the same account must set "relatedOrderId" and "linkType", unless the policy allows otherwise. With the permission "orders.override", "duplicateReason" saves it anyway: the reason is audited and stored on the R7 exception, which stays open for review. When the policy already allows second orders, the reason is still stored; when the policy blocks them, the order is refused with or without a reason.',
      'Without "orderType", the type is inferred: a business customer is "business", an order of 5G products only is "5g", anything else "residential".',
      'If "portalLogin" belongs to another agent, the order is saved and an exception asks an admin to decide the credit.',
      'A user whose login belongs to an agent always creates orders for that agent and may leave out "agentId".',
      '"assignedEmployeeId" needs the permission "orders.assign". A user who sees only assigned orders is assigned the new order.',
    ],
    permission: 'orders.create',
    idempotent: true,
    body: orderCreateBody,
    status: 201,
    response: orderDetail,
    errors: [
      'contact_required',
      'duplicate_account',
      'invalid_reference',
      'idempotency_key_reused',
      'forbidden',
      'already_purged',
    ],
    example: {
      body: {
        status: 'booked',
        customer: {
          type: 'person',
          firstName: 'Jane',
          lastName: 'Doe',
          phone: '604-555-0123',
          email: 'jane@example.com',
        },
        address: {
          street: '12 Main St',
          city: 'Calgary',
          province: 'AB',
          postalCode: 'T2T 2T2',
        },
        accountNumber: '099-1234-5678',
        saleDate: '2027-01-04',
        agentId: '01900000-0000-7000-8000-000000000001',
        sourceId: '01900000-0000-7000-8000-000000000002',
        lines: [{ productId: '01900000-0000-7000-8000-000000000003' }],
      },
    },
  }),
  update: endpoint({
    method: 'PATCH',
    path: '/orders/:id',
    tag: 'orders',
    summary: 'Change an order’s details',
    notes: [
      'Statuses cannot be changed here. Use the transition and payout endpoints.',
      'Changing the agent sets the attribution rule to "manual" and clears the agent-credit exception.',
      'Send "confirmAgent": true to keep the current agent and clear that exception.',
      'Changing "agentId" or sending "confirmAgent" needs the permission "orders.reassign_agent", and "assignedEmployeeId" needs "orders.assign".',
    ],
    permission: 'orders.edit',
    params: idParams,
    ifMatch: true,
    body: z
      .object({
        saleDate: dateOnly,
        installDate: dateOnly.nullable(),
        orderNumber: text(50).nullable(),
        accountNumber: text(50).nullable(),
        agentId: id,
        confirmAgent: z.literal(true),
        sourceId: id,
        orderType,
        assignedEmployeeId: id.nullable(),
        isRenewal: z.boolean(),
        relatedOrderId: id.nullable(),
        linkType: z.enum(['renewal', 'add_on']).nullable(),
        address: addressInput,
      })
      .partial(),
    response: orderDetail,
    errors: ['not_found', 'duplicate_account', 'invalid_reference', 'forbidden', 'already_purged'],
    example: { body: { installDate: '2027-01-12' } },
  }),
  counts: endpoint({
    method: 'GET',
    path: '/orders/counts',
    tag: 'orders',
    summary: 'Count the orders that match the list filters',
    notes: [
      'Takes the same filters as GET /orders. Counts by the meaning of each status: "open" waits for an install, "installed" earns commission, "cancelled" ended before or after the install.',
    ],
    permission: 'orders.view',
    query: orderFilters,
    response: z.object({
      total: z.int(),
      open: z.int(),
      installed: z.int(),
      cancelled: z.int(),
    }),
  }),
  installCounts: endpoint({
    method: 'GET',
    path: '/orders/install-counts',
    tag: 'orders',
    summary: 'Count the open orders to install today and tomorrow, and those past due',
    notes: [
      'The same orders as the install board: open (booked or scheduled), within what the user can see.',
      'Dates are business dates in BUSINESS_TIMEZONE.',
    ],
    permission: 'orders.view',
    response: z.object({
      today: dateOnly.describe('The business today'),
      tomorrow: dateOnly,
      todayCount: z.int(),
      tomorrowCount: z.int(),
      pastDue: z.int().describe('Open orders whose install date is before today'),
    }),
  }),
  installBoard: endpoint({
    method: 'GET',
    path: '/orders/install-board',
    tag: 'orders',
    summary: 'Open orders to install in a date range, and those past due',
    notes: [
      'Lists orders whose status is open (booked or scheduled) and whose install date falls in the range, sorted by install date.',
      '"pastDue" lists open orders whose install date is before the business today, oldest first, up to 200.',
      'The range is at most 31 days.',
    ],
    permission: 'orders.view',
    query: z
      .object({ from: dateOnly, to: dateOnly })
      .refine(({ from, to }) => from <= to, { message: 'from must not be after to', path: ['to'] })
      .refine(({ from, to }) => Date.parse(to) - Date.parse(from) <= 30 * 86_400_000, {
        message: 'The range is at most 31 days',
        path: ['to'],
      }),
    response: z.object({
      today: dateOnly.describe('The business today'),
      items: z.array(orderSummary).describe('Up to 2,000 orders'),
      total: z.int().describe('Every matching order, also those beyond the 2,000 listed'),
      pastDue: z.array(orderSummary),
      pastDueTotal: z.int().describe('Every past-due order, also those beyond the 200 listed'),
    }),
  }),
  bulk: endpoint({
    method: 'POST',
    path: '/orders/bulk',
    tag: 'orders',
    summary: 'Change many orders at once',
    notes: [
      'Each order is changed in its own transaction, with the same checks and audit entry as the single-order endpoint, so one failure does not undo the others.',
      '"status" needs "orders.transition", "installDate" needs "orders.edit", and "assign" needs "orders.assign". An order the user cannot see is reported as "not_found".',
      'Repeating a request with the same Idempotency-Key and body returns the first answer and changes nothing; the same key with another body is refused.',
      'The result lists every order with "ok", or the error code it met.',
    ],
    permission: 'orders.view',
    idempotent: true,
    body: z.object({
      orderIds: z.array(id).min(1).max(200),
      change: z.discriminatedUnion('kind', [
        z.object({
          kind: z.literal('status'),
          toStatusId: id,
          installDate: dateOnly.optional(),
          reason: text(2000).optional(),
        }),
        z.object({ kind: z.literal('installDate'), installDate: dateOnly.nullable() }),
        z.object({ kind: z.literal('assign'), assignedEmployeeId: id.nullable() }),
      ]),
    }),
    response: z.object({
      succeeded: z.int(),
      failed: z.int(),
      results: z.array(
        z.object({
          orderId: id,
          ok: z.boolean(),
          code: z
            .string()
            .nullable()
            .describe('The error code, as the single-order endpoint gives it'),
          message: z.string().nullable(),
        }),
      ),
    }),
    errors: ['forbidden', 'idempotency_key_reused', 'request_in_progress'],
    example: {
      body: {
        orderIds: ['01900000-0000-7000-8000-000000000001'],
        change: { kind: 'installDate', installDate: '2027-01-12' },
      },
    },
  }),
  transition: endpoint({
    method: 'POST',
    path: '/orders/:id/transitions',
    tag: 'orders',
    summary: 'Change the order status',
    notes: [
      'Send "toStatusId" to move to a configured status (GET /order-statuses lists the steps). "to" names a stage instead, for older clients: the order takes a configured step into that stage, preferring the stage default.',
      'Steps between statuses of the same stage change only the status: commission and history of the stage stay as they are.',
      'A status on the "scheduled" or "installed" stage needs an install date, either here or already on the order.',
      'Reaching "installed" makes the commission "expected". Reaching "cancelled" makes a commission that is not due "void".',
      '"force": true allows a step that is not configured, marked as needing override, or to an inactive status. It needs the permission "orders.override" and a reason.',
    ],
    permission: 'orders.transition',
    params: idParams,
    idempotent: true,
    body: z
      .object({
        to: serviceStatus.optional(),
        toStatusId: id.optional(),
        occurredAt: timestamp.optional().describe('Defaults to now; cannot be in the future'),
        installDate: dateOnly.optional(),
        reason: text(2000).optional(),
        force: z.boolean().default(false),
      })
      .refine((body) => (body.to === undefined) !== (body.toStatusId === undefined), {
        message: 'Send either "to" or "toStatusId"',
        path: ['toStatusId'],
      }),
    response: orderDetail,
    errors: [
      'not_found',
      'invalid_reference',
      'transition_not_allowed',
      'override_reason_required',
      'contact_required',
      'install_date_required',
      'version_conflict',
      'idempotency_key_reused',
    ],
    example: { body: { to: 'installed', installDate: '2027-01-12' } },
  }),
  recordPayout: endpoint({
    method: 'POST',
    path: '/orders/:id/payout-events',
    tag: 'payouts',
    summary: 'Change the commission status',
    notes: [
      'Allowed: not_due to expected or void; expected to paid or missing; paid to clawed_back; missing to disputed; disputed to paid.',
      'Leave out "amountCents" when the amount is unknown. Do not send 0.',
      'A clawback amount must be negative. Other amounts cannot be negative.',
      '"force": true allows any other change. It needs the permission "orders.override" and a reason.',
    ],
    permission: 'payouts.record',
    params: idParams,
    idempotent: true,
    body: z
      .object({
        to: commissionStatus,
        occurredAt: timestamp.optional().describe('Defaults to now; cannot be in the future'),
        amountCents: z.int().min(-100_000_000).max(100_000_000).optional(),
        payPeriod: text(50).optional().describe('For example "2027-01-B"'),
        reference: text(191).optional().describe('Statement or dispute reference'),
        reason: text(2000).optional(),
        force: z.boolean().default(false),
      })
      .refine(
        ({ to, amountCents: a }) => a === undefined || (to === 'clawed_back' ? a < 0 : a >= 0),
        { message: 'Only a clawback is negative', path: ['amountCents'] },
      ),
    response: orderDetail,
    errors: [
      'not_found',
      'transition_not_allowed',
      'override_reason_required',
      'version_conflict',
      'idempotency_key_reused',
    ],
    example: { body: { to: 'paid', amountCents: 12000, payPeriod: '2027-01-B' } },
  }),
  remove: endpoint({
    method: 'POST',
    path: '/orders/:id/delete',
    tag: 'orders',
    summary: 'Delete an order',
    notes: [
      'A soft delete: the order leaves every list, report and search, and can be restored.',
      'Only a draft or cancelled order whose commission is not due or void can be deleted, so no money moves.',
      'Open exceptions of the order are resolved. The reason is audited.',
    ],
    permission: 'orders.delete',
    params: idParams,
    ifMatch: true,
    body: z.object({ reason: text(500) }),
    status: 204,
    response: null,
    errors: ['not_found', 'order_not_deletable'],
  }),
  restore: endpoint({
    method: 'POST',
    path: '/orders/:id/restore',
    tag: 'orders',
    summary: 'Restore a deleted order',
    notes: [
      'The reconciliation rules run again, so its exceptions reopen if still true.',
      'If another live order took its account meanwhile, rule R7 applies as on a save: give `duplicateReason` (needs `orders.override`) to restore it anyway.',
    ],
    permission: 'orders.delete',
    params: idParams,
    body: z.object({ reason: text(500), duplicateReason: text(500).optional() }),
    response: orderDetail,
    errors: ['not_found', 'duplicate_account'],
  }),
  deleted: endpoint({
    method: 'GET',
    path: '/orders/deleted',
    tag: 'orders',
    summary: 'List deleted orders',
    notes: ['Most recently deleted first.'],
    permission: 'orders.delete',
    query: pageQuery,
    response: page(
      z.object({
        id,
        customerName: z.string(),
        accountNumber: z.string().nullable(),
        orderNumber: z.string().nullable(),
        saleDate: dateOnly,
        deletedAt: timestamp,
        deletedBy: z.object({ id, name: z.string() }).nullable(),
        reason: z.string().nullable(),
      }),
    ),
  }),
  addNote: endpoint({
    method: 'POST',
    path: '/orders/:id/notes',
    tag: 'orders',
    summary: 'Add a note to an order',
    notes: [
      'Text that looks like a customer’s sign-in details is refused.',
      'With "parentId", the note answers another note of the same order. Replies are one level deep: the parent must start a thread, so a reply to a reply is refused.',
    ],
    permission: 'orders.view',
    params: idParams,
    body: z.object({
      body: text(5000),
      parentId: id.optional().describe('The note this one answers, on the same order'),
    }),
    status: 201,
    response: z.object({ id }),
    errors: ['not_found', 'already_purged'],
  }),
};

const customerSchema = z.object({
  id,
  version,
  type: customerType,
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  legalName: z.string().nullable(),
  name: z.string(),
  phone: z.string().nullable().describe(masked),
  email: z.string().nullable().describe(masked),
  orderCount: z.int(),
  purgedAt: timestamp
    .nullable()
    .describe('When the personal data was removed (retention); its fields are then blank'),
});

export const customers = {
  list: endpoint({
    method: 'GET',
    path: '/customers',
    tag: 'customers',
    summary: 'List customers',
    notes: ['Phone and email are partly hidden for everyone in lists.'],
    permission: 'customers.view',
    query: pageQuery.extend({
      search: z
        .string()
        .trim()
        .min(2)
        .max(100)
        .optional()
        .describe('Part of an order’s name, account or order number'),
      phone: z.string().max(40).optional().describe('Exact phone number, in any format'),
    }),
    response: page(customerSchema),
  }),
  get: endpoint({
    method: 'GET',
    path: '/customers/:id',
    tag: 'customers',
    summary: 'Read a customer and their orders',
    permission: 'customers.view',
    params: idParams,
    response: customerSchema.extend({ orders: z.array(orderSummary) }),
    errors: ['not_found'],
  }),
  reveal: endpoint({
    method: 'POST',
    path: '/customers/:id/reveal',
    tag: 'customers',
    summary: 'Show a customer’s full contact details',
    notes: ['Every call is written to the audit log.'],
    permission: 'customers.unmask',
    params: idParams,
    response: z.object({
      phone: z.string().nullable(),
      email: z.string().nullable(),
      addresses: z.array(z.object({ id, text: z.string() })),
    }),
    errors: ['not_found'],
  }),
  update: endpoint({
    method: 'PATCH',
    path: '/customers/:id',
    tag: 'customers',
    summary: 'Change a customer',
    permission: 'customers.edit',
    params: idParams,
    ifMatch: true,
    body: z
      .object({
        firstName: text(191).nullable(),
        lastName: text(191),
        legalName: text(191),
        phone: phone.nullable(),
        email: email.nullable(),
      })
      .partial(),
    response: customerSchema,
    errors: ['not_found', 'already_purged'],
  }),
};
