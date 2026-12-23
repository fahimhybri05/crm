import { PURGE_REQUEST_KINDS, RETENTION_KINDS } from '@crm/domain';
import { z } from 'zod';
import { dateOnly, id, page, pageQuery, text, timestamp } from './common.js';
import { endpoint } from './endpoint.js';

export const retentionKind = z.enum(RETENTION_KINDS);
const perKind = <T extends z.ZodType>(value: T) =>
  z.object(
    Object.fromEntries(RETENTION_KINDS.map((kind) => [kind, value])) as Record<
      (typeof RETENTION_KINDS)[number],
      T
    >,
  );

const tag = 'retention';

export const retention = {
  summary: endpoint({
    method: 'GET',
    path: '/retention',
    tag,
    summary: 'How many records are past their retention period, kind by kind',
    notes: [
      'A record is due when its last change is before the cutoff: today less the period in Business rules (retention).',
      'customers: every order of the customer is cancelled or disconnected with its commission paid, void or clawed back and no exception open, and nothing changed since the cutoff. leads: never became an order. applicants: not accepted. agreements: the uploaded file, by upload date, once its order (if any) is settled with no open exception, or an upload never confirmed once its review period is over. imports: the raw rows of an imported order file (the file itself is not stored), by import date. statements: an uploaded commission statement, by upload date: the file is removed and the cells of its rows blanked; amounts, matches and what applying did stay.',
      'The status lookup log is cleaned every day on its own and is not listed.',
    ],
    permission: 'retention.purge',
    response: z.object({
      enabled: z.boolean().describe('Whether the scheduled purge may run'),
      months: perKind(z.int()).describe('How long each kind is kept, from Business rules'),
      cutoffs: perKind(dateOnly),
      due: perKind(z.int()),
      lookupLogDays: z.int(),
    }),
  }),
  due: endpoint({
    method: 'GET',
    path: '/retention/due',
    tag,
    summary: 'List the records of one kind that are due, oldest change first',
    permission: 'retention.purge',
    query: pageQuery.extend({ kind: retentionKind }),
    response: page(
      z.object({
        id,
        label: z.string().describe('Name, or file name for agreements, imports and statements'),
        lastChangeAt: timestamp,
      }),
    ),
  }),
  purge: endpoint({
    method: 'POST',
    path: '/retention/purge',
    tag,
    summary: 'Remove the personal data of every record of one kind that is due',
    notes: [
      'count must equal the number due right now, as GET /retention shows it; if it differs, nothing is purged.',
      'A purge cannot be undone except from a backup. Rows stay: names, contact details, addresses, notes, raw import rows and extracted text are blanked, and stored files are deleted. Orders, amounts, commission lines, events and the audit log do not change.',
      'Purging a customer also purges the leads converted into its orders, the notes of its orders, every raw import row that touched its orders and its agreement files.',
      'Audited as retention.purged with the kind, the count and the record ids, never the removed data.',
    ],
    permission: 'retention.purge',
    body: z.object({ kind: retentionKind, count: z.int().min(1) }),
    response: z.object({ purged: z.int() }),
    errors: ['retention_disabled', 'purge_count_changed'],
  }),
  request: endpoint({
    method: 'POST',
    path: '/retention/requests',
    tag,
    summary: 'Remove the personal data of one customer, lead or applicant on request',
    notes: [
      'For a privacy request. Works whether or not the scheduled purge is switched on.',
      "confirmName must be the record's name (letter case and spacing do not count).",
      'A customer is refused while any of its orders is still running, its commission is not settled, or an exception on its orders is open (purge_blocked).',
      'Cannot be undone except from a backup. Audited as retention.requested with the reason.',
    ],
    permission: 'retention.purge',
    body: z.object({
      kind: z.enum(PURGE_REQUEST_KINDS),
      id,
      reason: text(500).describe('Why, such as the date and channel of the privacy request'),
      confirmName: text(300),
    }),
    response: z.object({ purgedAt: timestamp }),
    errors: ['not_found', 'already_purged', 'purge_blocked'],
  }),
};
