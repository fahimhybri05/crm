import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLES, NO_ACCESS_SETTINGS, resolveAccess, type RoleAccess } from '../src/index.js';

const role = (code: string): RoleAccess => {
  const found = DEFAULT_ROLES.find((entry) => entry.code === code);
  if (!found) throw new Error(`No role ${code}`);
  return found;
};

const resolve = (
  roles: RoleAccess[],
  settings: Partial<typeof NO_ACCESS_SETTINGS> = {},
  agentId: string | null = null,
) =>
  resolveAccess({
    userId: 'user-1',
    agentId,
    roles,
    settings: { ...NO_ACCESS_SETTINGS, ...settings },
  });

describe('resolveAccess', () => {
  it('gives an existing role every order and its permissions unchanged', () => {
    const access = resolve([role('finance')]);
    expect(access.scope).toEqual({ kind: 'all' });
    expect(access.permissions).toEqual([...role('finance').permissions].sort());
  });

  it('limits an agent to the orders of the linked agent', () => {
    expect(resolve([role('agent')], {}, 'agent-7').scope).toEqual({
      kind: 'own',
      agentId: 'agent-7',
    });
  });

  it('matches no order for an agent login without a linked agent', () => {
    expect(resolve([role('agent')]).scope).toEqual({ kind: 'own', agentId: null });
  });

  it('takes the broadest scope of several roles', () => {
    expect(resolve([role('agent'), role('finance')], {}, 'agent-7').scope).toEqual({
      kind: 'all',
    });
  });

  it('lets a user setting narrow the scope to assigned orders', () => {
    expect(resolve([role('employee')], { orderScope: 'assigned' }).scope).toEqual({
      kind: 'assigned',
      userId: 'user-1',
    });
  });

  it('hides commission from an employee unless the user setting shows it', () => {
    const hidden = resolve([role('employee')]).permissions;
    expect(hidden).not.toContain('payouts.view');
    expect(hidden).not.toContain('commission.view_own');
    const shown = resolve([role('employee')], { canViewCommission: true }).permissions;
    expect(shown).toContain('payouts.view');
    expect(shown).toContain('commission.view_own');
  });

  it('never adds a permission the roles lack', () => {
    const access = resolve([role('agent')], { canViewCommission: true, canChangeStatus: true });
    expect(access.permissions).not.toContain('orders.transition');
    expect(access.permissions).not.toContain('commission.view_dealer');
  });

  it('takes away status changes and exports', () => {
    const access = resolve([role('employee')], { canChangeStatus: false, canExport: false });
    expect(access.permissions).not.toContain('orders.transition');
    expect(access.permissions).not.toContain('reports.export');
    expect(access.permissions).toContain('orders.edit');
  });

  it('takes away the leads inbox', () => {
    expect(resolve([role('employee')]).permissions).toContain('leads.manage');
    const access = resolve([role('employee')], { canViewLeads: false });
    expect(access.permissions).not.toContain('leads.view');
    expect(access.permissions).not.toContain('leads.manage');
  });

  it('keeps the website editor with the owner', () => {
    expect(resolve([role('super_admin')]).permissions).toContain('cms.manage');
    expect(resolve([role('admin')]).permissions).not.toContain('cms.manage');
    expect(resolve([role('agent')]).permissions).not.toContain('leads.view');
  });

  it('drops whole-book permissions when the scope is narrowed', () => {
    const access = resolve([role('admin')], { orderScope: 'assigned' });
    expect(access.permissions).not.toContain('imports.upload');
    expect(access.permissions).not.toContain('audit.view');
    expect(access.permissions).not.toContain('payouts.record');
    expect(access.permissions).not.toContain('payouts.view');
    expect(access.permissions).toContain('orders.view');
  });

  it('gives a user without roles nothing', () => {
    expect(resolve([])).toEqual({ permissions: [], scope: { kind: 'own', agentId: null } });
  });
});

describe('default roles', () => {
  it('never lets an agent see dealer commission or change status', () => {
    const { permissions } = role('agent');
    expect(permissions).not.toContain('commission.view_dealer');
    expect(permissions).not.toContain('orders.transition');
    expect(permissions).not.toContain('orders.reassign_agent');
  });

  it('keeps agent reassignment away from employees', () => {
    expect(role('employee').permissions).not.toContain('orders.reassign_agent');
  });
});
