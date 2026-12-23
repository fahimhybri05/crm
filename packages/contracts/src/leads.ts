import { LEAD_CHANNELS, LEAD_STAGES } from '@crm/domain';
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
import { statusTone } from './order-statuses.js';

const tag = 'leads';
const masked = 'Masked. POST /leads/:id/reveal shows it in full';

export const leadStage = z.enum(LEAD_STAGES);
export const leadChannel = z.enum(LEAD_CHANNELS);

const leadStatusRef = z.object({
  id,
  code: z.string(),
  name: z.string(),
  stage: leadStage,
  tone: statusTone,
});

const leadStatusSchema = leadStatusRef.extend({
  version,
  sortOrder: z.int(),
  active: z.boolean(),
  isDefault: z
    .boolean()
    .describe('The status the system uses for its stage, for example on new leads'),
});

const person = z.object({ id, name: z.string() });

const leadSummary = z.object({
  id,
  version,
  channel: leadChannel,
  name: z.string(),
  phone: z.string().describe(masked),
  email: z.string().nullable().describe(masked),
  postalCode: z.string().nullable(),
  serviceInterest: z.string().nullable(),
  status: leadStatusRef,
  assignedUser: person.nullable(),
  followUpOn: dateOnly.nullable(),
  followUpOverdue: z.boolean().describe('The follow-up date is before today, in business time'),
  duplicateOfId: id.nullable().describe('An earlier lead with the same phone or email'),
  convertedOrderId: id.nullable(),
  purgedAt: timestamp
    .nullable()
    .describe('When the personal data was removed (retention); its fields are then blank'),
  createdAt: timestamp,
});

const relatedLead = z.object({ id, name: z.string(), status: leadStatusRef, createdAt: timestamp });

const leadDetail = leadSummary.extend({
  address: z.string().nullable().describe(masked),
  message: z.string().nullable(),
  sourcePage: z.string().nullable(),
  referrer: z.string().nullable(),
  utm: z.object({
    source: z.string().nullable(),
    medium: z.string().nullable(),
    campaign: z.string().nullable(),
    term: z.string().nullable(),
    content: z.string().nullable(),
  }),
  consentText: z.string().nullable(),
  consentAt: timestamp.nullable(),
  convertedAt: timestamp.nullable(),
  duplicateOf: relatedLead.nullable().describe('null when it is outside what the user can see'),
  duplicates: z.array(relatedLead).describe('Later leads flagged as copies of this one'),
  notes: z.array(z.object({ id, body: z.string(), createdAt: timestamp, author: person })),
  canManage: z.boolean().describe('Whether the user may change this lead'),
});

const phone = text(50).describe('Any common format; saved as +1XXXXXXXXXX');
const postalCode = text(10).describe('A1A 1A1');

const leadInput = z.object({
  name: text(191),
  phone,
  email: z.email().max(191).nullish(),
  address: z.string().trim().max(500).nullish(),
  postalCode: postalCode.nullish(),
  serviceInterest: z.string().trim().max(50).nullish(),
  message: z.string().trim().max(5000).nullish(),
  assignedUserId: id.nullish(),
  followUpOn: dateOnly.nullish(),
});

export const leadFilters = pageQuery.extend({
  statusId: id.optional(),
  stage: leadStage.optional(),
  assignee: z
    .union([id, z.enum(['me', 'none'])])
    .optional()
    .describe('A user id, "me" or "none" (not assigned)'),
  service: z.string().max(50).optional(),
  createdFrom: dateOnly.optional().describe('Created on or after this business date'),
  createdTo: dateOnly.optional().describe('Created on or before this business date'),
  followUp: z
    .enum(['today', 'overdue'])
    .optional()
    .describe(
      'today: due today. overdue: due before today. Both leave out converted and closed leads',
    ),
  duplicates: queryFlag.optional().describe('true: only leads flagged as possible duplicates'),
  q: z.string().trim().min(2).max(100).optional().describe('Name, phone or email contains'),
});

const statusCode = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{1,50}$/)
  .describe('Letters, digits and underscores; cannot be changed later');

export const leads = {
  list: endpoint({
    method: 'GET',
    path: '/leads',
    tag,
    summary: 'List leads, newest first',
    notes: [
      'Users who see every order see every lead; others see the leads assigned to them.',
      'Filters combine with AND.',
    ],
    permission: 'leads.view',
    query: leadFilters,
    response: page(leadSummary),
  }),
  counts: endpoint({
    method: 'GET',
    path: '/leads/counts',
    tag,
    summary: 'Counters for the leads inbox',
    notes: ['Counted within what the user can see. Business dates are in BUSINESS_TIMEZONE.'],
    permission: 'leads.view',
    response: z.object({
      new: z.int().describe('Leads in the "new" stage'),
      dueToday: z.int(),
      overdue: z.int(),
    }),
  }),
  assignees: endpoint({
    method: 'GET',
    path: '/leads/assignees',
    tag,
    summary: 'Users a lead can be assigned to',
    notes: ['Active users who may manage leads.'],
    permission: 'leads.view',
    response: z.object({ items: z.array(person) }),
  }),
  get: endpoint({
    method: 'GET',
    path: '/leads/:id',
    tag,
    summary: 'Read a lead with its notes',
    permission: 'leads.view',
    params: idParams,
    response: leadDetail,
    errors: ['not_found'],
  }),
  create: endpoint({
    method: 'POST',
    path: '/leads',
    tag,
    summary: 'Enter a lead by hand, for example from a phone call',
    notes: ['The lead starts in the default status of the "new" stage.'],
    permission: 'leads.manage',
    body: leadInput,
    status: 201,
    response: leadDetail,
    errors: ['invalid_reference'],
    example: { body: { name: 'Sam Tester', phone: '604 555 0100', postalCode: 'V6B 1A1' } },
  }),
  update: endpoint({
    method: 'PATCH',
    path: '/leads/:id',
    tag,
    summary: 'Change a lead: status, assignee, follow-up date or contact fields',
    notes: [
      'A lead becomes converted only when an order is created from it (POST /orders with leadId).',
      'A converted lead cannot change its status.',
    ],
    permission: 'leads.manage',
    params: idParams,
    ifMatch: true,
    body: leadInput
      .omit({ message: true })
      .extend({ name: text(191), phone, statusId: id })
      .partial(),
    response: leadDetail,
    errors: [
      'not_found',
      'invalid_reference',
      'transition_not_allowed',
      'lead_converted',
      'already_purged',
    ],
    example: {
      body: { statusId: '019b4500-0000-7000-8000-000000000003', followUpOn: '2026-12-29' },
    },
  }),
  reveal: endpoint({
    method: 'POST',
    path: '/leads/:id/reveal',
    tag,
    summary: 'Show a lead’s full contact details',
    notes: ['Needs "leads.view" too. Every call is written to the audit log.'],
    permission: 'customers.unmask',
    params: idParams,
    response: z.object({
      phone: z.string(),
      email: z.string().nullable(),
      address: z.string().nullable(),
    }),
    errors: ['not_found', 'forbidden'],
  }),
  addNote: endpoint({
    method: 'POST',
    path: '/leads/:id/notes',
    tag,
    summary: 'Add a note to a lead',
    notes: [
      "Notes are never changed or removed, except that a purge of the lead's personal data blanks their text.",
    ],
    permission: 'leads.manage',
    params: idParams,
    body: z.object({ body: text(5000) }),
    status: 201,
    response: leadDetail,
    errors: ['not_found', 'already_purged'],
  }),
};

export const leadStatuses = {
  list: endpoint({
    method: 'GET',
    path: '/lead-statuses',
    tag,
    summary: 'List lead statuses',
    notes: ['Sorted by sortOrder. Inactive statuses are listed so that old leads can show them.'],
    permission: 'leads.view',
    response: z.object({ items: z.array(leadStatusSchema) }),
  }),
  create: endpoint({
    method: 'POST',
    path: '/lead-statuses',
    tag,
    summary: 'Add a lead status',
    notes: ['The stage cannot be changed later, because leads and reports depend on it.'],
    permission: 'reference.manage',
    body: z.object({
      code: statusCode,
      name: text(100),
      stage: leadStage,
      tone: statusTone.default('neutral'),
      sortOrder: z.int().min(0).max(10_000).optional(),
    }),
    status: 201,
    response: leadStatusSchema,
    errors: ['already_exists'],
    example: { body: { code: 'callback_booked', name: 'Callback booked', stage: 'working' } },
  }),
  update: endpoint({
    method: 'PATCH',
    path: '/lead-statuses/:id',
    tag,
    summary: 'Rename, reorder, colour or retire a lead status',
    notes: [
      '"isDefault": true makes this status the one the system uses for its stage.',
      'The default status of a stage cannot be made inactive.',
    ],
    permission: 'reference.manage',
    params: idParams,
    ifMatch: true,
    body: z
      .object({
        name: text(100),
        tone: statusTone,
        sortOrder: z.int().min(0).max(10_000),
        active: z.boolean(),
        isDefault: z.literal(true),
      })
      .partial(),
    response: leadStatusSchema,
    errors: ['not_found', 'status_is_default'],
  }),
};
