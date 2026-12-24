export const PERMISSIONS = [
  'orders.view',
  'orders.create',
  'orders.edit',
  'orders.transition',
  'orders.override',
  'orders.assign',
  'orders.reassign_agent',
  'orders.delete',
  'customers.view',
  'customers.edit',
  'customers.unmask',
  'payouts.view',
  'payouts.record',
  'commission.rates',
  'commission.pay',
  'commission.view_own',
  'commission.view_dealer',
  'commission.reconcile',
  'imports.upload',
  'imports.run',
  'files.download',
  'leads.view',
  'leads.manage',
  'applicants.view',
  'applicants.manage',
  'cms.manage',
  'exceptions.view',
  'exceptions.resolve',
  'reports.view',
  'reports.export',
  'ad_spend.view',
  'ad_spend.manage',
  'reference.manage',
  'policies.manage',
  'users.manage',
  'api_tokens.manage',
  'retention.purge',
  'agreements.inspect',
  'audit.view',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/**
 * Which orders a user sees. all: every order. assigned: orders assigned to the user.
 * own: orders credited to the agent linked to the user.
 */
export const ORDER_SCOPES = ['all', 'assigned', 'own'] as const;
export type OrderScopeKind = (typeof ORDER_SCOPES)[number];

export interface RoleDefinition {
  code: string;
  name: string;
  requiresTwoFactor: boolean;
  /** Default for users of the role; a user's own setting replaces it. */
  orderScope: OrderScopeKind;
  /** Whether users of the role see commission amounts unless their own setting says otherwise. */
  showsCommission: boolean;
  permissions: readonly Permission[];
}

const OWNER_ONLY: readonly Permission[] = [
  'orders.override',
  'orders.delete',
  'policies.manage',
  'users.manage',
  'api_tokens.manage',
  'retention.purge',
  'agreements.inspect',
  'commission.rates',
  'cms.manage',
];

/** Starting roles. Once seeded, the database is the source of truth. */
export const DEFAULT_ROLES: readonly RoleDefinition[] = [
  {
    code: 'super_admin',
    name: 'Super Admin',
    requiresTwoFactor: false,
    orderScope: 'all',
    showsCommission: true,
    permissions: PERMISSIONS,
  },
  {
    code: 'admin',
    name: 'Admin',
    requiresTwoFactor: false,
    orderScope: 'all',
    showsCommission: true,
    permissions: PERMISSIONS.filter((p) => !OWNER_ONLY.includes(p)),
  },
  {
    code: 'data_entry',
    name: 'Data Entry',
    requiresTwoFactor: false,
    orderScope: 'all',
    showsCommission: false,
    permissions: [
      'orders.view',
      'orders.create',
      'customers.view',
      'imports.upload',
      'files.download',
      'exceptions.view',
    ],
  },
  {
    code: 'finance',
    name: 'Finance',
    requiresTwoFactor: false,
    orderScope: 'all',
    showsCommission: true,
    permissions: [
      'orders.view',
      'customers.view',
      'payouts.view',
      'payouts.record',
      'commission.pay',
      'commission.view_own',
      'commission.view_dealer',
      'exceptions.view',
      'reports.view',
      'reports.export',
      'ad_spend.view',
      'ad_spend.manage',
    ],
  },
  {
    code: 'auditor',
    name: 'Auditor',
    requiresTwoFactor: false,
    orderScope: 'all',
    showsCommission: true,
    permissions: [
      'orders.view',
      'customers.view',
      'payouts.view',
      'commission.view_own',
      'commission.view_dealer',
      'exceptions.view',
      'reports.view',
      'ad_spend.view',
      'applicants.view',
      'audit.view',
    ],
  },
  {
    code: 'employee',
    name: 'Employee',
    requiresTwoFactor: false,
    orderScope: 'all',
    showsCommission: false,
    permissions: [
      'orders.view',
      'orders.create',
      'orders.edit',
      'orders.transition',
      'orders.assign',
      'customers.view',
      'customers.edit',
      'customers.unmask',
      'files.download',
      'payouts.view',
      'commission.view_own',
      'leads.view',
      'leads.manage',
      'exceptions.view',
      'exceptions.resolve',
      'reports.view',
      'reports.export',
    ],
  },
  {
    code: 'agent',
    name: 'Agent',
    requiresTwoFactor: false,
    orderScope: 'own',
    showsCommission: true,
    permissions: [
      'orders.view',
      'orders.create',
      'orders.edit',
      'customers.view',
      'customers.edit',
      'customers.unmask',
      'files.download',
      'commission.view_own',
      'reports.view',
      'reports.export',
    ],
  },
];
