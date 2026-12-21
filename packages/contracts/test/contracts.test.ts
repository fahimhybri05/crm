import { describe, expect, it } from 'vitest';
import { allEndpoints, api } from '../src/index.js';

describe('endpoint definitions', () => {
  it('have unique routes', () => {
    const routes = allEndpoints.map((e) => `${e.method} ${e.path}`);
    expect(new Set(routes).size).toBe(routes.length);
  });

  it('state who may call them', () => {
    for (const e of allEndpoints)
      expect(e.permission ?? e.access, `${e.method} ${e.path}`).toBeDefined();
  });

  it('describe every path parameter', () => {
    for (const e of allEndpoints) {
      const names = [...e.path.matchAll(/:(\w+)/g)].map((m) => m[1]);
      expect(Object.keys(e.params?.shape ?? {}), e.path).toEqual(names);
    }
  });

  it('have valid request examples', () => {
    for (const e of allEndpoints)
      if (e.example && 'body' in e.example)
        expect(e.body?.safeParse(e.example.body).error, e.path).toBeUndefined();
  });
});

describe('order input', () => {
  const body = api.orders.create.example.body;
  it('normalizes the postal code', () => {
    const address = { ...body.address, postalCode: 't2t2t2' };
    expect(api.orders.create.body.parse({ ...body, address }).address?.postalCode).toBe('T2T 2T2');
  });
  it('refuses two customers, half a link and an early install', () => {
    const bad = [
      { customerId: body.agentId },
      { linkType: 'renewal' },
      { installDate: '2026-01-01' },
    ];
    for (const change of bad)
      expect(api.orders.create.body.safeParse({ ...body, ...change }).success).toBe(false);
  });
  it('names a missing required field plainly', () => {
    const result = api.orders.create.body.safeParse({ ...body, sourceId: undefined });
    expect(result.error?.issues).toMatchObject([{ path: ['sourceId'], message: 'Required' }]);
  });
});
