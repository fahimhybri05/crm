import type { OrderScope } from './access.js';
import type { Permission } from './permissions.js';

/** The emails the CRM sends to users. */
export const NOTIFICATION_KINDS = [
  'install_digest',
  'status_changed',
  'payout_paid',
  'lead_assigned',
  'lead_created',
  'applicant_created',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NotificationAccess {
  permissions: readonly Permission[];
  scope: OrderScope;
  agentId: string | null;
}

const has = (access: NotificationAccess, permission: Permission): boolean =>
  access.permissions.includes(permission);

/**
 * Which emails can reach a user, from what the user may see. A kind the user could never receive
 * is not offered as a choice, and is never sent even if a stored choice says yes.
 */
export function notificationKindsFor(access: NotificationAccess): NotificationKind[] {
  const seesOrders = has(access, 'orders.view');
  const kinds: NotificationKind[] = [];
  // Installs in the user's own scope: every order, their assigned orders or their own sales.
  if (seesOrders) kinds.push('install_digest');
  // Sent to the order's agent and its assigned employee. Someone who sees every order is told
  // of a change only as the assigned employee, which needs the narrower scopes.
  if (seesOrders && access.scope.kind !== 'all') kinds.push('status_changed');
  if (access.agentId && has(access, 'commission.view_own')) kinds.push('payout_paid');
  if (has(access, 'leads.view')) kinds.push('lead_assigned');
  // New leads go to the addresses in Website settings, or else to those who manage users.
  if (has(access, 'users.manage')) kinds.push('lead_created');
  // A new agent application, to those who handle applications.
  if (has(access, 'applicants.manage')) kinds.push('applicant_created');
  return kinds;
}

/** Whether each kind is on for a user who has not chosen (`BusinessPolicy.notifications`). */
export type EmailDefaults = Readonly<Record<NotificationKind, boolean>>;

/** Whether a user receives a kind: offered to them, and on by their choice or by default. */
export function receives(
  access: NotificationAccess,
  kind: NotificationKind,
  choices: ReadonlyMap<NotificationKind, boolean>,
  defaults: EmailDefaults,
): boolean {
  return notificationKindsFor(access).includes(kind) && (choices.get(kind) ?? defaults[kind]);
}

/**
 * Whether the install-tomorrow digest is due: at or after the set hour of the business day. The
 * caller runs it at most once per business date.
 */
export const installDigestDue = (businessHour: number, fromHour: number): boolean =>
  businessHour >= fromHour;
