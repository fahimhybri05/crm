export const PERMISSIONS = [
  'orders.view',
  'orders.create',
  'orders.edit',
  'orders.transition',
  'orders.override',
  'customers.view',
  'customers.edit',
  'customers.unmask',
  'payouts.view',
  'payouts.record',
  'commission.rates',
  'commission.pay',
  'imports.upload',
  'imports.run',
  'exceptions.view',
  'exceptions.resolve',
  'reports.view',
  'reports.export',
  'reference.manage',
  'policies.manage',
  'users.manage',
  'audit.view',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export interface RoleDefinition {
  code: string;
  name: string;
  requiresTwoFactor: boolean;
  permissions: readonly Permission[];
}

const OWNER_ONLY: readonly Permission[] = [
  'orders.override',
  'policies.manage',
  'users.manage',
  'commission.rates',
];

/** Starting roles. Once seeded, the database is the source of truth. */
export const DEFAULT_ROLES: readonly RoleDefinition[] = [
  { code: 'super_admin', name: 'Super Admin', requiresTwoFactor: true, permissions: PERMISSIONS },
  {
    code: 'admin',
    name: 'Admin',
    requiresTwoFactor: true,
    permissions: PERMISSIONS.filter((p) => !OWNER_ONLY.includes(p)),
  },
  {
    code: 'data_entry',
    name: 'Data Entry',
    requiresTwoFactor: false,
    permissions: [
      'orders.view',
      'orders.create',
      'customers.view',
      'imports.upload',
      'exceptions.view',
    ],
  },
  {
    code: 'finance',
    name: 'Finance',
    requiresTwoFactor: true,
    permissions: [
      'orders.view',
      'customers.view',
      'payouts.view',
      'payouts.record',
      'commission.pay',
      'exceptions.view',
      'reports.view',
      'reports.export',
    ],
  },
  {
    code: 'auditor',
    name: 'Auditor',
    requiresTwoFactor: false,
    permissions: [
      'orders.view',
      'customers.view',
      'payouts.view',
      'exceptions.view',
      'reports.view',
      'audit.view',
    ],
  },
];
