import type { BusinessPolicy } from './policy.js';

export type ContactField = 'phone' | 'email';

/** Returns the contact fields still needed before a new order can be booked. */
export function missingBookingContact(
  contact: { phone: string | null; email: string | null },
  policy: BusinessPolicy,
): ContactField[] {
  const missing: ContactField[] = [];
  if (!contact.phone) missing.push('phone');
  if (!contact.email) missing.push('email');
  switch (policy.bookingContact) {
    case 'phone_and_email':
      return missing;
    case 'phone':
      return missing.filter((field) => field === 'phone');
    case 'either':
      return missing.length === 2 ? missing : [];
    case 'none':
      return [];
  }
}

export type SameAccountDecision = 'allow' | 'warn' | 'block';

export function checkSameAccount(
  input: {
    existingOrders: number;
    linkedToExisting: boolean;
    /** A reason given to save an unlinked second order anyway (spec §5.4). */
    overridden?: boolean;
  },
  policy: BusinessPolicy,
): SameAccountDecision {
  if (input.existingOrders === 0) return 'allow';
  switch (policy.sameAccountOrders) {
    case 'linked_only':
      if (input.linkedToExisting) return 'allow';
      // Saved, but R7 stays open so someone reviews the second order.
      return input.overridden ? 'warn' : 'block';
    case 'warn':
      return 'warn';
    case 'block':
      return 'block';
  }
}

export type AttributionRule = 'folder' | 'oasys_login' | 'manual';

export interface Attribution {
  agentId: string;
  rule: AttributionRule;
  /** agentId is null when the login is not mapped to any agent. */
  portalLogin: { alias: string; agentId: string | null } | null;
}

/** True when an admin still has to choose or confirm the credited agent. */
export function attributionNeedsReview(attribution: Attribution, policy: BusinessPolicy): boolean {
  const { agentId, portalLogin, rule } = attribution;
  if (!portalLogin || portalLogin.agentId === agentId || rule === 'manual') return false;
  return !(policy.agentCredit === 'folder' && rule === 'folder');
}
