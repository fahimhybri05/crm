import type { OrderScopeKind, Permission } from './permissions.js';

/** What one role contributes to a user's access. */
export interface RoleAccess {
  orderScope: OrderScopeKind;
  showsCommission: boolean;
  permissions: readonly string[];
}

/** A user's own settings. null keeps what the roles give. */
export interface AccessSettings {
  orderScope: OrderScopeKind | null;
  canViewCommission: boolean | null;
  canChangeStatus: boolean | null;
  canExport: boolean | null;
  canViewLeads: boolean | null;
}

export const NO_ACCESS_SETTINGS: AccessSettings = {
  orderScope: null,
  canViewCommission: null,
  canChangeStatus: null,
  canExport: null,
  canViewLeads: null,
};

/** Orders a user may see. An "own" scope without a linked agent matches no order. */
export type OrderScope =
  { kind: 'all' } | { kind: 'assigned'; userId: string } | { kind: 'own'; agentId: string | null };

export interface ResolvedAccess {
  permissions: Permission[];
  scope: OrderScope;
}

const BREADTH: Record<OrderScopeKind, number> = { own: 0, assigned: 1, all: 2 };

/** Each setting, when false, takes these permissions away. A setting never adds one. */
const TAKEN_AWAY = {
  canViewCommission: [
    'payouts.view',
    'payouts.record',
    'commission.rates',
    'commission.pay',
    'commission.view_own',
    'commission.view_dealer',
  ],
  canChangeStatus: ['orders.transition', 'orders.override'],
  canExport: ['reports.export'],
  canViewLeads: ['leads.view', 'leads.manage'],
} as const satisfies Record<string, readonly Permission[]>;

/**
 * These read or change every order at once, so they would bypass a narrower scope. A user who
 * sees only some orders loses them.
 */
const WHOLE_BOOK: readonly Permission[] = [
  'imports.upload',
  'imports.run',
  'audit.view',
  'users.manage',
  'policies.manage',
  'payouts.view',
  'payouts.record',
  'commission.rates',
  'commission.pay',
];

/** The broadest scope among the user's roles, unless the user has a scope of their own. */
export function scopeKind(roles: readonly RoleAccess[], settings: AccessSettings): OrderScopeKind {
  if (settings.orderScope) return settings.orderScope;
  return roles.reduce<OrderScopeKind>(
    (widest, role) => (BREADTH[role.orderScope] > BREADTH[widest] ? role.orderScope : widest),
    'own',
  );
}

export function resolveAccess(input: {
  userId: string;
  agentId: string | null;
  roles: readonly RoleAccess[];
  settings: AccessSettings;
}): ResolvedAccess {
  const { userId, agentId, roles, settings } = input;
  const granted = new Set(roles.flatMap((role) => role.permissions));
  const showsCommission = settings.canViewCommission ?? roles.some((role) => role.showsCommission);
  const allowed = {
    canViewCommission: showsCommission,
    canChangeStatus: settings.canChangeStatus ?? true,
    canExport: settings.canExport ?? true,
    canViewLeads: settings.canViewLeads ?? true,
  };
  for (const [setting, permissions] of Object.entries(TAKEN_AWAY)) {
    if (!allowed[setting as keyof typeof allowed]) {
      for (const permission of permissions) granted.delete(permission);
    }
  }
  const kind = roles.length === 0 ? 'own' : scopeKind(roles, settings);
  if (kind !== 'all') {
    for (const permission of WHOLE_BOOK) granted.delete(permission);
  }
  const scope: OrderScope =
    kind === 'all' ? { kind } : kind === 'assigned' ? { kind, userId } : { kind, agentId };
  return { permissions: [...granted].sort() as Permission[], scope };
}
