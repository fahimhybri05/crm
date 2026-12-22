import type { Permission } from './permissions.js';

/**
 * What a public API token may read, area by area. A token gets only the areas ticked when it is
 * made, and never more than its owner may do at the time of each request.
 */
export const API_TOKEN_SCOPES = [
  'orders',
  'customers',
  'leads',
  'commission',
  'reports',
  'contact_details',
] as const;
export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];

/** The permissions each scope stands for. Only permissions that read are listed. */
export const API_TOKEN_SCOPE_PERMISSIONS: Readonly<Record<ApiTokenScope, readonly Permission[]>> = {
  // Orders bring the reference lists they use: agents, sources, products, statuses.
  orders: ['orders.view', 'exceptions.view'],
  customers: ['customers.view'],
  leads: ['leads.view'],
  commission: ['commission.view_own', 'commission.view_dealer', 'payouts.view'],
  reports: ['reports.view', 'reports.export', 'ad_spend.view'],
  // Answers mask phone numbers and email addresses; this scope allows the audited reveal.
  contact_details: ['customers.unmask'],
};

/** How long a new token lives, in days. Every token ends; none lasts more than a year. */
export const API_TOKEN_LIFETIMES = [30, 90, 365] as const;
export type ApiTokenLifetime = (typeof API_TOKEN_LIFETIMES)[number];

/** Shown at the start of every token, so a leaked one is easy to recognize in a scan. */
export const API_TOKEN_PREFIX = 'crm_';

/** What a token may do now: its scopes, cut down to what its owner may do. */
export function apiTokenPermissions(
  ownerPermissions: readonly string[],
  scopes: readonly ApiTokenScope[],
): Permission[] {
  const owned = new Set(ownerPermissions);
  return [...new Set(scopes.flatMap((scope) => API_TOKEN_SCOPE_PERMISSIONS[scope]))].filter(
    (permission) => owned.has(permission),
  );
}

/**
 * The only endpoints that are not GET yet open to a token: reveals of contact details. Each is a
 * POST only because it writes its audit entry. Listed by path, so a new POST is never opened to
 * tokens by sharing a permission with these.
 */
export const API_TOKEN_REVEAL_PATHS: readonly string[] = [
  '/customers/:id/reveal',
  '/leads/:id/reveal',
];

/**
 * Tokens only read. A token may call an endpoint that reads (GET) and needs a permission the
 * token holds, or one of the reveals above with the permission it needs.
 * An endpoint without a permission (the session, a user's own settings) is never for a token.
 */
export function apiTokenMayCall(
  endpoint: { method: string; path: string; permission?: string | undefined },
  permissions: ReadonlySet<string>,
): boolean {
  if (!endpoint.permission || !permissions.has(endpoint.permission)) return false;
  if (endpoint.method === 'GET') return true;
  return endpoint.method === 'POST' && API_TOKEN_REVEAL_PATHS.includes(endpoint.path);
}
