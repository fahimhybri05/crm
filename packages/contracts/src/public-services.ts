import { APPLICANT_STATUSES } from '@crm/domain';
import { z } from 'zod';
import { dateOnly, id, idParams, page, pageQuery, text, timestamp, version } from './common.js';
import { endpoint } from './endpoint.js';

const spamFields = {
  website: z
    .string()
    .max(500)
    .nullish()
    .describe('Honeypot: a hidden field that people leave empty'),
  formToken: z
    .string()
    .max(200)
    .describe('From GET /public/form-token, fetched when the form is shown'),
  turnstileToken: z.string().max(4096).nullish(),
};

export const applicantStatus = z.enum(APPLICANT_STATUSES);
const person = z.object({ id, name: z.string() });

export const publicServices = {
  lookupStatus: endpoint({
    method: 'POST',
    path: '/public/order-status',
    tag: 'website',
    summary: 'Look up an order by account number and postal code',
    notes: [
      'No sign-in. Allowed from the addresses in WEBSITE_ORIGIN. Ten requests a minute per client address. Off (404) until Website settings turns it on.',
      'Answers with the stage and install date of each order on the account whose service address has that postal code, newest first, at most the number set in Business rules (statusLookup.maxOrders, 5 to start). Drafts are left out. No name, product, address or amount is ever shown.',
      'A wrong pair and an unknown account get the same answer, so the answer says nothing about which part was wrong.',
      'Each try is counted before it is answered, refused tries included; a try that finds an order is not a failure. Past the failure limits in Business rules (statusLookup: 5 per account number, 20 per client address, within 60 minutes, to start), lookups for that number or from that address are refused with "rate_limited" until the failures of the window have passed. An IPv6 client counts by its /64.',
      'Form tokens can be reused for 24 hours, so without Turnstile the failure limits are the only check on guessing.',
      'Lookups are logged with keyed hashes of the account number and client address, never with what was typed.',
      'A filled honeypot or a form token that is not valid gets the not-found answer and is not logged. When Turnstile is on, turnstileToken is required.',
    ],
    access: 'public',
    rateLimit: 10,
    body: z.object({
      accountNumber: text(30).describe('As on the bill: 099-1234-5678 or 9 digits'),
      postalCode: text(10).describe('Of the service address'),
      ...spamFields,
    }),
    response: z.object({
      found: z.boolean(),
      orders: z.array(
        z.object({
          stage: z.string().describe('Such as "Installation booked" or "Installed"'),
          installDate: dateOnly
            .nullable()
            .describe('Shown while the installation is booked and once it is done'),
        }),
      ),
    }),
    errors: ['not_found', 'captcha_failed'],
    example: {
      body: {
        accountNumber: '099-1234-5678',
        postalCode: 'V6B 1A1',
        formToken: '1798012345678.4f1c0b6a9e2d7c35a1b8',
      },
    },
  }),
  apply: endpoint({
    method: 'POST',
    path: '/public/agent-applications',
    tag: 'website',
    summary: 'Send the "Become an agent" form',
    notes: [
      'No sign-in. Allowed from the addresses in WEBSITE_ORIGIN. Five requests a minute per client address. Off (404) until Website settings turns it on.',
      'A filled honeypot, or a form token that is not valid, is answered like a success and saved nowhere. When Turnstile is on, turnstileToken is required.',
      'The consent text in force is saved with the application.',
    ],
    access: 'public',
    rateLimit: 5,
    body: z.object({
      name: text(191),
      phone: text(50),
      email: z.email().max(191),
      city: z.string().trim().max(191).nullish(),
      experience: z
        .string()
        .trim()
        .max(2000)
        .nullish()
        .describe('Sales experience, in their words'),
      message: z.string().trim().max(5000).nullish(),
      consent: z.literal(true, { error: 'Agree to be contacted to send the form' }),
      sourcePage: z.string().trim().max(2000).nullish(),
      ...spamFields,
    }),
    status: 202,
    response: z.object({ message: z.string() }),
    errors: ['not_found', 'captcha_failed'],
    example: {
      body: {
        name: 'Sam Tester',
        phone: '604 555 0100',
        email: 'sam@example.com',
        city: 'Calgary',
        consent: true,
        formToken: '1798012345678.4f1c0b6a9e2d7c35a1b8',
      },
    },
  }),
};

const applicantSummary = z.object({
  id,
  version,
  name: z.string(),
  phone: z.string(),
  email: z.string(),
  city: z.string().nullable(),
  status: applicantStatus,
  assignedUser: person.nullable(),
  agent: z.object({ id, code: z.string(), displayName: z.string() }).nullable(),
  purgedAt: timestamp
    .nullable()
    .describe('When the personal data was removed (retention); its fields are then blank'),
  createdAt: timestamp,
});

const applicantDetail = applicantSummary.extend({
  experience: z.string().nullable(),
  message: z.string().nullable(),
  sourcePage: z.string().nullable(),
  consentText: z.string(),
  consentAt: timestamp,
  notes: z.array(z.object({ id, body: z.string(), createdAt: timestamp, author: person })),
});

const tag = 'applicants';

export const applicants = {
  list: endpoint({
    method: 'GET',
    path: '/applicants',
    tag,
    summary: 'List agent applications, newest first',
    permission: 'applicants.view',
    query: pageQuery.extend({
      status: applicantStatus.optional(),
      open: z
        .enum(['true', 'false'])
        .transform((value) => value === 'true')
        .optional()
        .describe('true: only applications not yet accepted or declined'),
      assignee: z
        .union([id, z.enum(['me', 'none'])])
        .optional()
        .describe('A user id, "me" or "none" (not assigned)'),
      q: z.string().trim().min(2).max(100).optional().describe('Name, phone or email contains'),
    }),
    response: page(applicantSummary),
  }),
  assignees: endpoint({
    method: 'GET',
    path: '/applicants/assignees',
    tag,
    summary: 'Users an application can be assigned to',
    notes: ['Active users who may manage applications.'],
    permission: 'applicants.view',
    response: z.object({ items: z.array(person) }),
  }),
  get: endpoint({
    method: 'GET',
    path: '/applicants/:id',
    tag,
    summary: 'Read an application with its notes',
    notes: ['Shows the latest 200 notes, oldest first.'],
    permission: 'applicants.view',
    params: idParams,
    response: applicantDetail,
    errors: ['not_found'],
  }),
  update: endpoint({
    method: 'PATCH',
    path: '/applicants/:id',
    tag,
    summary: 'Change the status, the assignee or the linked agent',
    notes: [
      'An agent can be linked only to an accepted application, and one agent to one application. Create the agent on the Agents and sources page first.',
      'Every change is audited.',
    ],
    permission: 'applicants.manage',
    params: idParams,
    ifMatch: true,
    body: z
      .object({
        status: applicantStatus,
        assignedUserId: id.nullable(),
        agentId: id.nullable(),
      })
      .partial()
      .refine((body) => Object.keys(body).length > 0, 'Change at least one field'),
    response: applicantDetail,
    errors: ['not_found', 'invalid_reference', 'already_exists', 'already_purged'],
    example: { body: { status: 'interview' } },
  }),
  addNote: endpoint({
    method: 'POST',
    path: '/applicants/:id/notes',
    tag,
    summary: 'Add a note to an application',
    notes: [
      "Notes are never changed or removed, except that a purge of the applicant's personal data blanks their text.",
    ],
    permission: 'applicants.manage',
    params: idParams,
    body: z.object({ body: text(5000) }),
    status: 201,
    response: applicantDetail,
    errors: ['not_found', 'already_purged'],
  }),
};
