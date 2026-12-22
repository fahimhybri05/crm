import { describe, expect, it } from 'vitest';
import { apiTokenMayCall, apiTokenPermissions } from '../src/index.js';

describe('API tokens', () => {
  it('never holds more than its owner', () => {
    const owner = ['orders.view', 'customers.view', 'orders.create', 'customers.unmask'];
    expect(apiTokenPermissions(owner, ['orders', 'commission']).sort()).toEqual(['orders.view']);
    expect(apiTokenPermissions(owner, ['customers', 'contact_details']).sort()).toEqual([
      'customers.unmask',
      'customers.view',
    ]);
    expect(apiTokenPermissions(owner, [])).toEqual([]);
  });

  it('reads only, with the contact details reveal as the one POST', () => {
    const held = new Set(['orders.view', 'customers.unmask', 'orders.create']);
    const call = (method: string, path: string, permission?: string) =>
      apiTokenMayCall({ method, path, permission }, held);
    expect(call('GET', '/orders', 'orders.view')).toBe(true);
    expect(call('GET', '/leads', 'leads.view')).toBe(false);
    expect(call('GET', '/auth/session')).toBe(false);
    expect(call('POST', '/orders', 'orders.create')).toBe(false);
    expect(call('POST', '/customers/:id/reveal', 'customers.unmask')).toBe(true);
    // Another POST needing the same permission stays closed.
    expect(call('POST', '/customers/:id/export', 'customers.unmask')).toBe(false);
    expect(call('PATCH', '/customers/:id/reveal', 'customers.unmask')).toBe(false);
  });
});
