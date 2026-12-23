import { NOTIFICATION_KINDS } from '@crm/domain';
import { z } from 'zod';
import { endpoint } from './endpoint.js';

const tag = 'auth';

const choice = z.object({
  kind: z.enum(NOTIFICATION_KINDS),
  email: z.boolean().describe('true: the user gets this email'),
});

const preferences = z.object({
  emailConfigured: z
    .boolean()
    .describe('false: no mail server is set (SMTP_HOST), so no email is sent at all'),
  items: z
    .array(choice)
    .describe('Only the kinds that can reach this user, from what they may see. Default: on'),
});

export const notifications = {
  get: endpoint({
    method: 'GET',
    path: '/auth/notifications',
    tag,
    access: 'full',
    summary: 'Your email notifications',
    notes: [
      'install_digest: the orders to install tomorrow, once a day from the hour in Business rules (notifications.installDigestHour). Needs orders.view.',
      'status_changed: a status change on an order you sold or are assigned to, made by someone else. Offered to users who see only their own or their assigned orders.',
      'payout_paid: your monthly payout was marked paid. Offered to agent logins that see their own commission.',
      'lead_assigned: someone else assigned a lead to you. Needs leads.view.',
      'lead_created: a new lead arrived. Offered to users who manage users; they get it only when Website settings name no other recipients.',
      'applicant_created: a new agent application arrived through the website. Needs applicants.manage.',
      'Emails hold no customer name, phone, email or address: they say what happened and link to the CRM.',
    ],
    response: preferences,
  }),
  save: endpoint({
    method: 'PUT',
    path: '/auth/notifications',
    tag,
    access: 'full',
    summary: 'Switch your email notifications on or off',
    notes: [
      'Send the kinds to change; kinds left out keep their choice. A kind that cannot reach you is refused.',
      'Each change is written to the audit log.',
    ],
    body: z.object({ items: z.array(choice).min(1).max(NOTIFICATION_KINDS.length) }),
    response: preferences,
  }),
};
