import { z } from 'zod';
import { dateOnly, id, idParams, page, pageQuery, text, timestamp, version } from './common.js';
import { endpoint } from './endpoint.js';
import { orderCreateBody } from './orders.js';

export const AGREEMENT_ITEM_STATUSES = [
  'processing',
  'extracted',
  'needs_review',
  'duplicate',
  'failed',
  'confirmed',
  'skipped',
] as const;
export const agreementItemStatus = z
  .enum(AGREEMENT_ITEM_STATUSES)
  .describe(
    'processing: being read. extracted: every required field found. needs_review: a field is missing or uncertain. duplicate: the account or order number is already on an order. failed: the file could not be read. confirmed: an order was created. skipped: set aside by a reviewer.',
  );

const field = <T extends z.ZodType>(value: T) =>
  z
    .object({
      value,
      confidence: z.enum(['high', 'low']).describe('low: check it before confirming'),
      source: z.enum(['pdf', 'filename']),
    })
    .nullable();

export const agreementFields = z.object({
  template: z.enum(['rogers_cis', 'oasys_confirmation', 'unknown']),
  reference: z.string().nullable().describe("The provider's id of the document"),
  customerName: field(z.string()),
  accountNumber: field(z.string()),
  orderNumber: field(z.string()),
  phone: field(z.string()),
  email: field(z.string()),
  serviceAddress: field(
    z.object({
      street: z.string().nullable(),
      city: z.string().nullable(),
      province: z.string().nullable(),
      postalCode: z.string().nullable(),
    }),
  ),
  saleDate: field(dateOnly),
  monthlyCents: field(z.int()),
  orderType: field(z.enum(['residential', 'business'])),
  portalLogin: field(z.string()).describe('The provider portal login the sale was entered under'),
  services: z.array(
    z.object({
      section: z.string(),
      kind: z.enum(['service', 'promotion', 'equipment']),
      text: z.string(),
      amountCents: z.int(),
    }),
  ),
  warnings: z.array(z.string()),
});

const person = z.object({ id, name: z.string() });

export const agreementItemSummary = z.object({
  id,
  version,
  batchId: id,
  status: agreementItemStatus,
  fileId: id,
  fileName: z.string(),
  byteSize: z.int(),
  uploadedAt: timestamp,
  uploadedBy: person,
  template: z.enum(['rogers_cis', 'oasys_confirmation', 'unknown']).nullable(),
  customerName: z.string().nullable(),
  identifier: z.string().nullable().describe('Account number, else order number'),
  saleDate: dateOnly.nullable(),
  error: z.string().nullable(),
  sameFileAs: id.nullable().describe('An earlier upload of exactly the same file'),
  duplicateOrderId: id
    .nullable()
    .describe('The order that already uses this account or order number'),
  orderId: id.nullable().describe('The order created on confirm'),
  orderDeleted: z
    .boolean()
    .describe('The order created on confirm was deleted; the agreement can be read again'),
});

export const agreementItemDetail = agreementItemSummary.extend({
  fields: agreementFields.nullable().describe('null while processing or when the file failed'),
  hint: z
    .object({ name: z.string().nullable(), phone: z.string().nullable() })
    .describe('Read from the file name: suggestions only'),
  suggestions: z
    .array(z.object({ key: z.string(), text: z.string(), productId: id.nullable() }))
    .describe('One per service line; productId comes from a remembered mapping, never a guess'),
  batch: z.object({
    agentId: id.nullable(),
    sourceId: id.nullable(),
    saleDate: dateOnly.nullable(),
  }),
  method: z.enum(['text', 'ocr']).nullable(),
});

export const agreementBatch = z.object({
  id,
  agentId: id.nullable(),
  sourceId: id.nullable(),
  saleDate: dateOnly.nullable(),
  createdAt: timestamp,
});

const scopeNote =
  'Users who see every order see every upload; others see only the files they uploaded.';

export const agreements = {
  createBatch: endpoint({
    method: 'POST',
    path: '/agreement-batches',
    tag: 'agreements',
    summary: 'Start an upload batch',
    notes: [
      'The agent, source and sale date given here prefill every order of the batch.',
      'Then send each PDF to POST /agreement-batches/:id/files, one request per file.',
    ],
    permission: 'orders.create',
    body: z.object({
      agentId: id.nullish(),
      sourceId: id.nullish(),
      saleDate: dateOnly.nullish(),
    }),
    status: 201,
    response: agreementBatch,
    errors: ['invalid_reference'],
  }),
  upload: endpoint({
    method: 'POST',
    path: '/agreement-batches/:id/files',
    tag: 'agreements',
    summary: 'Upload one agreement PDF',
    notes: [
      'The file must be a PDF. Some portals wrap the PDF in a few bytes of HTML; the PDF inside is kept and the rest dropped.',
      'Encrypted PDFs and PDFs with scripts, launch actions or embedded files are refused.',
      'The file is read in the background. Poll GET /agreement-items/:id until it leaves "processing".',
      'Uploading the same bytes again is allowed; the item points at the earlier one in "sameFileAs".',
      scopeNote,
    ],
    permission: 'orders.create',
    params: idParams,
    upload: true,
    status: 202,
    response: agreementItemSummary,
    errors: ['not_found', 'invalid_file', 'file_too_large', 'batch_full'],
    rateLimit: 120,
  }),
  list: endpoint({
    method: 'GET',
    path: '/agreement-items',
    tag: 'agreements',
    summary: 'List uploaded agreements',
    notes: ['Newest first.', scopeNote],
    permission: 'orders.create',
    query: pageQuery.extend({
      status: agreementItemStatus.optional(),
      batchId: id.optional(),
    }),
    response: page(agreementItemSummary),
  }),
  counts: endpoint({
    method: 'GET',
    path: '/agreement-items/counts',
    tag: 'agreements',
    summary: 'Count uploaded agreements by status',
    notes: [scopeNote],
    permission: 'orders.create',
    response: z.record(z.enum(AGREEMENT_ITEM_STATUSES), z.int()),
  }),
  get: endpoint({
    method: 'GET',
    path: '/agreement-items/:id',
    tag: 'agreements',
    summary: 'Get an uploaded agreement with what was read from it',
    notes: [scopeNote],
    permission: 'orders.create',
    params: idParams,
    response: agreementItemDetail,
    errors: ['not_found'],
  }),
  confirm: endpoint({
    method: 'POST',
    path: '/agreement-items/:id/confirm',
    tag: 'agreements',
    summary: 'Create the order from a reviewed agreement',
    notes: [
      '"order" takes the same fields as POST /orders, as the reviewer corrected them.',
      'The order, the attached file and the confirmed item are saved together, or nothing is.',
      '"rememberProducts" stores each service line key as a product alias, so the next agreement with the same line is mapped automatically. A key already mapped to another product is left as it is.',
      'Remembering products needs the permission "reference.manage"; without it the list is ignored.',
    ],
    permission: 'orders.create',
    params: idParams,
    ifMatch: true,
    idempotent: true,
    body: z.object({
      order: orderCreateBody,
      rememberProducts: z
        .array(z.object({ key: text(191), productId: id }))
        .max(20)
        .default([]),
    }),
    response: agreementItemDetail,
    errors: [
      'not_found',
      'agreement_not_ready',
      'contact_required',
      'duplicate_account',
      'invalid_reference',
      'idempotency_key_reused',
    ],
  }),
  skip: endpoint({
    method: 'POST',
    path: '/agreement-items/:id/skip',
    tag: 'agreements',
    summary: 'Set an uploaded agreement aside without creating an order',
    permission: 'orders.create',
    params: idParams,
    ifMatch: true,
    body: z.object({ reason: text(500) }),
    response: agreementItemDetail,
    errors: ['not_found', 'agreement_not_ready'],
  }),
  retry: endpoint({
    method: 'POST',
    path: '/agreement-items/:id/retry',
    tag: 'agreements',
    summary: 'Read an uploaded agreement again',
    notes: ['Allowed until the agreement is confirmed. Every reading is kept.'],
    permission: 'orders.create',
    params: idParams,
    ifMatch: true,
    status: 202,
    response: agreementItemDetail,
    errors: ['not_found', 'agreement_not_ready'],
  }),
};

const comparedField = z.enum([
  'customerName',
  'accountNumber',
  'orderNumber',
  'phone',
  'email',
  'address',
  'saleDate',
]);

export const agreementReading = z.object({
  id,
  method: z.enum(['text', 'ocr']),
  template: z.enum(['rogers_cis', 'oasys_confirmation', 'unknown']),
  parserVersion: z.int().describe('Readings by an older parser may differ from newer ones'),
  readAt: timestamp,
  purged: z.boolean().describe('Removed under the retention rules: the text and fields are blank'),
  text: z.string().describe('What pdftotext or OCR read from the file'),
  differences: z
    .array(
      z.object({
        field: comparedField,
        read: z.string(),
        saved: z.string().nullable().describe('What the order holds now'),
      }),
    )
    .describe(
      'Fields this reading found that differ from the order. A field not read is never listed',
    ),
});

export const orderAgreement = z.object({
  itemId: id,
  fileId: id,
  fileName: z.string(),
  uploadedAt: timestamp,
  fileRemoved: z.boolean().describe('The PDF was removed under the retention rules'),
  rereadRequestedAt: timestamp
    .nullable()
    .describe('A new reading was asked for and has not finished yet'),
  rereadError: z.string().nullable().describe('Why the last reading asked for failed'),
  readings: z.array(agreementReading).describe('Newest first, at most 10'),
});

export const orderAgreements = {
  list: endpoint({
    method: 'GET',
    path: '/orders/:id/agreements',
    tag: 'agreements',
    summary: "Read the order's agreements: raw text and how each reading compares with the order",
    notes: [
      'The text and the compared values hold unmasked personal data (phone, email, address), so every read is audited.',
      'The order is never changed from a reading; differences are for a person to check.',
    ],
    permission: 'agreements.inspect',
    params: idParams,
    response: z.object({ items: z.array(orderAgreement) }),
    errors: ['not_found'],
  }),
  reread: endpoint({
    method: 'POST',
    path: '/orders/:id/agreements/:itemId/reread',
    tag: 'agreements',
    summary: "Read an order's agreement again with the current parser",
    notes: [
      'The worker reads the stored PDF again and adds a reading; the order and its confirmed agreement do not change.',
      'Asking again while a reading is waiting changes nothing.',
    ],
    permission: 'agreements.inspect',
    params: z.object({ id, itemId: id }),
    status: 202,
    response: orderAgreement,
    errors: ['not_found', 'agreement_file_removed'],
  }),
};

export const files = {
  download: endpoint({
    method: 'GET',
    path: '/files/:id',
    tag: 'files',
    summary: 'Download a stored file',
    notes: [
      'Served inline with its own content type, so a browser can show a PDF.',
      'Allowed for the file of an order the user can see, or of an upload the user can see. Every download is audited.',
    ],
    permission: 'files.download',
    params: idParams,
    response: 'file',
    errors: ['not_found'],
  }),
};
