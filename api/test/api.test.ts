import { api, allEndpoints, toHttpRequest, type Endpoint, type ResponseOf } from '@crm/contracts';
import { Prisma, SYSTEM_USER_ID } from '@crm/db';
import { apiTokenMayCall, PERMISSIONS, RETENTION_DEFAULTS, type ApiTokenScope } from '@crm/domain';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { sha256, totpAt, totpStep } from '../src/auth/crypto.js';
import { businessToday, addDays } from '../src/common/format.js';
import { issueFormToken } from '../src/website/form-token.js';
import { CommissionEngine, StaleContext } from '../src/commission/engine.js';
import { Notifier } from '../src/notifications/notifier.js';
import { FILE_STORAGE } from '../src/common/tokens.js';
import type { FileStorage } from '../src/files/storage.js';
import { RetentionService } from '../src/retention/retention.service.js';
import { ImportRowOrderBackfill } from '../src/imports/import-row-orders.js';
import {
  APP_SECRET,
  PASSWORD,
  REVALIDATE_SECRET,
  SECOND_ORIGIN,
  startWorld,
  TURNSTILE_PASS,
  WEBSITE_ORIGIN,
  type Client,
  type World,
} from './harness.js';
import { agreementLines, textPdf } from './pdf.js';
import ExcelJS from 'exceljs';

const today = businessToday('America/Vancouver');
const missingId = '01900000-0000-7000-8000-00000000ffff';
const roleTwoFactor = (code: string, required: boolean) => ({
  params: { code },
  body: { required },
});

describe.each(['postgresql', 'mysql'] as const)('%s', (provider) => {
  let world: World;
  let owner: Client;
  let dataEntry: Client;
  let finance: Client;
  let auditor: Client;
  let agentId: string;
  let otherAgentId: string;
  let sourceId: string;
  let productId: string;
  let accounts = 1000;

  const nextAccount = () => `099-${provider === 'mysql' ? '2' : '1'}000-${(accounts += 1)}`;
  const orderBody = (change: object = {}) => ({
    customer: {
      type: 'person' as const,
      firstName: 'Jane',
      lastName: 'Example',
      phone: '604-555-0123',
      email: 'jane@example.com',
    },
    address: {
      street: '12 Main St',
      city: 'Calgary',
      province: 'AB' as const,
      postalCode: 'T2T2T2',
    },
    accountNumber: nextAccount(),
    saleDate: today,
    agentId,
    sourceId,
    lines: [{ productId }],
    ...change,
  });
  const createOrder = (change: object = {}, client = owner) =>
    client.ok(api.orders.create, { body: orderBody(change) });
  const move = (id: string, to: 'scheduled' | 'installed' | 'cancelled', change: object = {}) =>
    owner.ok(api.orders.transition, { params: { id }, body: { to, ...change } });
  const install = async (change: object = {}) => {
    const { id } = await createOrder(change);
    await move(id, 'scheduled', { installDate: today });
    return move(id, 'installed');
  };

  beforeAll(async () => {
    world = await startWorld(provider);
    [owner, dataEntry, finance, auditor] = await Promise.all([
      world.as('super_admin'),
      world.as('data_entry'),
      world.as('finance'),
      world.as('auditor'),
    ]);
    const agents = await owner.ok(api.reference.agents);
    const sources = await owner.ok(api.reference.sources);
    const products = await owner.ok(api.reference.products);
    agentId = agents.items[0]?.id ?? '';
    otherAgentId = agents.items[1]?.id ?? '';
    sourceId = sources.items[0]?.id ?? '';
    productId = products.items[0]?.id ?? '';
  });
  afterAll(() => world.stop());

  it('serves every documented endpoint and protects it', async () => {
    const visitor = world.client();
    for (const endpoint of allEndpoints) {
      // The slug is not valid, so the public page lookup answers 400 without reading a page.
      const params = {
        id: missingId,
        rowId: missingId,
        itemId: missingId,
        lineId: missingId,
        month: '2026-12',
        version: 1,
        slug: 'Not_A_Slug',
        code: 'nope',
      };
      const { status } = await visitor.raw(
        toHttpRequest(endpoint, { params } as never, { version: 1, idempotencyKey: 'abcdefgh' }),
      );
      const expected = endpoint.access === 'public' ? [200, 400] : [401];
      expect(expected, `${endpoint.method} ${endpoint.path}`).toContain(status);
    }
  });

  it('checks every permission', async () => {
    const nobody = await world.createUser('data_entry');
    await world.app.prisma.userRole.deleteMany({ where: { userId: nobody.id } });
    const client = world.client();
    await client.ok(api.auth.signIn, { body: { email: nobody.email, password: PASSWORD } });
    for (const endpoint of allEndpoints.filter((e) => e.permission)) {
      const { status } = await client.raw(
        toHttpRequest(endpoint, {
          params: {
            id: missingId,
            rowId: missingId,
            itemId: missingId,
            lineId: missingId,
            month: '2026-12',
            version: 1,
            code: 'nope',
          },
        } as never),
      );
      expect(status, `${endpoint.method} ${endpoint.path}`).toBe(403);
    }
  });

  describe('sign-in', () => {
    it('answers the same for an unknown email and a wrong password', async () => {
      const { email } = await world.createUser('data_entry');
      const client = world.client();
      const unknown = await client.fails(api.auth.signIn, {
        body: { email: 'nobody@example.com', password: PASSWORD },
      });
      const wrong = await client.fails(api.auth.signIn, { body: { email, password: 'wrong' } });
      expect(unknown.code).toBe('invalid_credentials');
      expect({ ...wrong, requestId: '' }).toEqual({ ...unknown, requestId: '' });
    });

    it('locks an account after ten failures', async () => {
      const { email } = await world.createUser('data_entry');
      const client = world.client();
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await client.fails(api.auth.signIn, { body: { email, password: 'wrong' } });
      }
      const locked = await client.fails(api.auth.signIn, { body: { email, password: PASSWORD } });
      expect(locked.code).toBe('invalid_credentials');
    });

    it('requires two-factor for no role until a Super Admin turns it on', async () => {
      const roles = await owner.ok(api.users.roles);
      expect(roles.items.filter((role) => role.requiresTwoFactor)).toEqual([]);
      expect(
        (await dataEntry.fails(api.users.setRoleTwoFactor, roleTwoFactor('finance', true))).code,
      ).toBe('forbidden');
      expect(
        (await owner.fails(api.users.setRoleTwoFactor, roleTwoFactor('nope', true))).code,
      ).toBe('not_found');
      const unchanged = await owner.ok(api.users.setRoleTwoFactor, roleTwoFactor('auditor', false));
      expect(unchanged).toMatchObject({ code: 'auditor', requiresTwoFactor: false });
      const auditor = await world.app.prisma.role.findUniqueOrThrow({ where: { code: 'auditor' } });
      const audited = await world.app.prisma.auditLog.count({
        where: { action: 'role.two_factor_changed', entityId: auditor.id },
      });
      expect(audited).toBe(0);

      // A Super Admin turns their own two-factor off like any other user.
      const { email } = await world.createUser('super_admin');
      const admin = world.client();
      expect((await admin.ok(api.auth.signIn, { body: { email, password: PASSWORD } })).next).toBe(
        null,
      );
      const { secret } = await admin.ok(api.auth.startTwoFactor);
      const { recoveryCodes } = await admin.ok(api.auth.confirmTwoFactor, {
        body: { code: totpAt(secret, totpStep()) },
      });
      expect((await admin.ok(api.auth.me)).twoFactorRequired).toBe(false);
      await admin.ok(api.auth.disableTwoFactor, {
        body: { password: PASSWORD, code: recoveryCodes[0] ?? '' },
      });
      expect((await admin.ok(api.auth.me)).twoFactorEnabled).toBe(false);
    });

    it('needs two-factor for roles that require it, and takes each code once', async () => {
      const signedIn = world.client();
      const early = await world.createUser('finance');
      await signedIn.ok(api.auth.signIn, { body: { email: early.email, password: PASSWORD } });
      await signedIn.ok(api.orders.list);
      await owner.ok(api.users.setRoleTwoFactor, roleTwoFactor('finance', true));
      // The requirement reaches a session that was already signed in.
      expect((await signedIn.fails(api.orders.list)).code).toBe('two_factor_setup_required');
      onTestFinished(async () => {
        await owner.ok(api.users.setRoleTwoFactor, roleTwoFactor('finance', false));
      });
      const changed = await world.app.prisma.auditLog.findFirstOrThrow({
        where: { action: 'role.two_factor_changed' },
        orderBy: { at: 'desc' },
      });
      expect(changed.diff).toMatchObject({ role: 'finance', from: false, to: true });
      const { email } = await world.createUser('finance');
      const client = world.client();
      const session = await client.ok(api.auth.signIn, { body: { email, password: PASSWORD } });
      expect(session.next).toBe('set_up_two_factor');
      expect((await client.fails(api.orders.list)).code).toBe('two_factor_setup_required');

      const { secret } = await client.ok(api.auth.startTwoFactor);
      const code = totpAt(secret, totpStep());
      const { recoveryCodes } = await client.ok(api.auth.confirmTwoFactor, { body: { code } });
      expect(recoveryCodes).toHaveLength(10);
      await client.ok(api.orders.list);

      const second = world.client();
      const pending = await second.ok(api.auth.signIn, { body: { email, password: PASSWORD } });
      expect(pending.next).toBe('two_factor');
      expect((await second.fails(api.orders.list)).code).toBe('two_factor_required');
      await second.fails(api.auth.verifyTwoFactor, { body: { code } });
      const recovery = { code: recoveryCodes[0] ?? '' };
      await second.ok(api.auth.verifyTwoFactor, { body: recovery });
      await second.ok(api.orders.list);

      const third = world.client();
      await third.ok(api.auth.signIn, { body: { email, password: PASSWORD } });
      await third.fails(api.auth.verifyTwoFactor, { body: recovery });
    });

    it('lets a user turn their own two-factor off, unless a role requires it', async () => {
      const { email } = await world.createUser('data_entry');
      const client = world.client();
      await client.ok(api.auth.signIn, { body: { email, password: PASSWORD } });
      const off = { password: PASSWORD, code: '123456' };
      expect((await client.fails(api.auth.disableTwoFactor, { body: off })).code).toBe('not_found');
      const { secret } = await client.ok(api.auth.startTwoFactor);
      const { recoveryCodes } = await client.ok(api.auth.confirmTwoFactor, {
        body: { code: totpAt(secret, totpStep()) },
      });
      expect(await client.ok(api.auth.me)).toMatchObject({
        twoFactorEnabled: true,
        twoFactorRequired: false,
      });
      const other = world.client();
      await other.ok(api.auth.signIn, { body: { email, password: PASSWORD } });
      // A session still waiting for its code cannot turn two-factor off.
      expect(
        (
          await other.fails(api.auth.disableTwoFactor, {
            body: { password: PASSWORD, code: recoveryCodes[1] ?? '' },
          })
        ).code,
      ).toBe('two_factor_required');
      await other.ok(api.auth.verifyTwoFactor, { body: { code: recoveryCodes[2] ?? '' } });
      // The right password with a wrong code is refused and counts towards the lockout.
      expect(
        (
          await client.fails(api.auth.disableTwoFactor, {
            body: { password: PASSWORD, code: 'wrong-code' },
          })
        ).code,
      ).toBe('invalid_credentials');
      const counted = await world.app.prisma.user.findFirstOrThrow({
        where: { email },
        select: { failedSignIns: true },
      });
      expect(counted.failedSignIns).toBeGreaterThan(0);
      const recovery = recoveryCodes[0] ?? '';
      // A wrong password refuses even with a good code, and does not use the code up.
      expect(
        (
          await client.fails(api.auth.disableTwoFactor, {
            body: { password: 'wrong password', code: recovery },
          })
        ).code,
      ).toBe('invalid_credentials');
      await client.ok(api.auth.disableTwoFactor, { body: { password: PASSWORD, code: recovery } });
      expect(await client.ok(api.auth.me)).toMatchObject({ twoFactorEnabled: false, next: null });
      expect((await other.fails(api.auth.me)).code).toBe('not_signed_in');
      const again = world.client();
      expect((await again.ok(api.auth.signIn, { body: { email, password: PASSWORD } })).next).toBe(
        null,
      );
      const audited = await world.app.prisma.auditLog.count({
        where: { action: 'auth.two_factor_disabled' },
      });
      expect(audited).toBeGreaterThan(0);

      await owner.ok(api.users.setRoleTwoFactor, roleTwoFactor('finance', true));
      onTestFinished(async () => {
        await owner.ok(api.users.setRoleTwoFactor, roleTwoFactor('finance', false));
      });
      const finance = await world.createUser('finance');
      const required = world.client();
      await required.ok(api.auth.signIn, { body: { email: finance.email, password: PASSWORD } });
      const financeSecret = (await required.ok(api.auth.startTwoFactor)).secret;
      const financeCodes = await required.ok(api.auth.confirmTwoFactor, {
        body: { code: totpAt(financeSecret, totpStep()) },
      });
      expect((await required.ok(api.auth.me)).twoFactorRequired).toBe(true);
      const refused = await required.fails(api.auth.disableTwoFactor, {
        body: { password: PASSWORD, code: financeCodes.recoveryCodes[0] ?? '' },
      });
      expect(refused.code).toBe('two_factor_mandatory');
    });

    it('ends other sessions when the password changes', async () => {
      const { email } = await world.createUser('data_entry');
      const [first, second] = [world.client(), world.client()];
      for (const client of [first, second]) {
        await client.ok(api.auth.signIn, { body: { email, password: PASSWORD } });
      }
      await first.ok(api.auth.changePassword, {
        body: { currentPassword: PASSWORD, newPassword: 'another long password' },
      });
      await first.ok(api.auth.me);
      expect((await second.fails(api.auth.me)).code).toBe('not_signed_in');
      await first.ok(api.auth.signOut);
      await first.fails(api.auth.me);
    });

    it('refuses changes sent from another website', async () => {
      const client = world.client();
      client.cookie = owner.cookie;
      client.origin = 'https://evil.example.com';
      const problem = await client.fails(api.orders.create, { body: orderBody() });
      expect(problem.code).toBe('origin_not_allowed');
    });

    it('accepts changes from every address in ADMIN_ORIGIN', async () => {
      const client = world.client();
      client.cookie = owner.cookie;
      client.origin = SECOND_ORIGIN;
      await client.ok(api.orders.create, { body: orderBody() });
    });
  });

  describe('users', () => {
    it('creates a user who must change the temporary password', async () => {
      const { user, temporaryPassword } = await owner.ok(api.users.create, {
        body: { email: 'New.User@example.com', displayName: 'New', roles: ['data_entry'] },
      });
      expect(user.email).toBe('new.user@example.com');
      const client = world.client();
      const body = { email: user.email, password: temporaryPassword };
      expect((await client.ok(api.auth.signIn, { body })).next).toBe('change_password');
      expect((await client.fails(api.orders.list)).code).toBe('password_change_required');
      await client.ok(api.auth.changePassword, {
        body: { currentPassword: temporaryPassword, newPassword: PASSWORD },
      });
      await client.ok(api.orders.list);

      await owner.ok(
        api.users.update,
        { params: { id: user.id }, body: { active: false } },
        { version: (await findUser(user.id)).version },
      );
      expect((await client.fails(api.orders.list)).code).toBe('not_signed_in');
      expect(
        (await owner.fails(api.users.update, { params: { id: user.id }, body: {} }, { version: 1 }))
          .code,
      ).toBe('version_conflict');
    });

    const findUser = async (id: string) => {
      const { items } = await owner.ok(api.users.list, { query: { limit: 200 } });
      const user = items.find((item) => item.id === id);
      if (!user) throw new Error('The user is not listed');
      return user;
    };

    it('stops people from changing their own roles', async () => {
      const { user } = await owner.ok(api.auth.me);
      const problem = await owner.fails(
        api.users.update,
        { params: { id: user.id }, body: { roles: ['data_entry'] } },
        { version: 1 },
      );
      expect(problem.code).toBe('forbidden');
    });

    it('resets access', async () => {
      const { id, email } = await world.createUser('data_entry');
      const { temporaryPassword } = await owner.ok(api.users.resetAccess, { params: { id } });
      const client = world.client();
      await client.fails(api.auth.signIn, { body: { email, password: PASSWORD } });
      await client.ok(api.auth.signIn, { body: { email, password: temporaryPassword } });
      expect((await owner.ok(api.users.roles)).items).toHaveLength(7);
    });
  });

  describe('orders', () => {
    it('follows an order from sale to payout and clawback', async () => {
      const order = await install();
      expect(order).toMatchObject({
        serviceStatus: 'installed',
        commissionStatus: 'expected',
        openExceptions: 0,
        contact: { phone: '••• ••• 0123', email: 'j•••@example.com' },
        address: { postalCode: 'T2T' },
      });
      const params = { id: order.id };
      const pay = { params, body: { to: 'paid' as const, amountCents: 12_000 } };
      const paid = await finance.ok(api.orders.recordPayout, pay);
      expect(paid.commissionStatus).toBe('paid');
      const clawed = await finance.ok(api.orders.recordPayout, {
        params,
        body: { to: 'clawed_back', amountCents: -12_000 },
      });
      expect(clawed.openExceptions).toBe(1);

      const { items } = await finance.ok(api.orders.timeline, { params });
      expect(items.filter((item) => item.kind === 'payout').map((item) => item.to)).toEqual([
        'clawed_back',
        'paid',
        'expected',
      ]);
      const limited = await dataEntry.ok(api.orders.timeline, { params });
      expect(limited.items.some((item) => item.kind === 'payout')).toBe(false);
    });

    it('voids commission on cancel and refuses impossible changes', async () => {
      const { id } = await createOrder();
      const params = { id };
      const early = await owner.fails(api.orders.transition, { params, body: { to: 'installed' } });
      expect(early.code).toBe('transition_not_allowed');
      const noDate = await owner.fails(api.orders.transition, {
        params,
        body: { to: 'scheduled' },
      });
      expect(noDate.code).toBe('install_date_required');
      expect((await move(id, 'cancelled')).commissionStatus).toBe('void');
      const back = { params, body: { to: 'booked' as const, force: true } };
      expect((await owner.fails(api.orders.transition, back)).code).toBe(
        'override_reason_required',
      );
      const forced = await owner.ok(api.orders.transition, {
        params,
        body: { ...back.body, reason: 'Cancelled by mistake' },
      });
      expect(forced.serviceStatus).toBe('booked');
    });

    it('creates once when a request is repeated, also at the same moment', async () => {
      const options = { idempotencyKey: `repeat-${provider}` };
      const body = orderBody();
      const orders = await Promise.all(
        [1, 2, 3].map(() => owner.ok(api.orders.create, { body }, options)),
      );
      expect(new Set(orders.map((order) => order.id)).size).toBe(1);

      const params = { id: orders[0]?.id ?? '' };
      const cancel = { params, body: { to: 'cancelled' as const } };
      await owner.ok(api.orders.transition, cancel, options);
      await owner.ok(api.orders.transition, cancel, options);
      const reused = { params, body: { to: 'scheduled' as const } };
      expect((await owner.fails(api.orders.transition, reused, options)).code).toBe(
        'idempotency_key_reused',
      );
    });

    it('needs contact details to book, but not for a draft', async () => {
      const customer = { type: 'person' as const, lastName: 'Example' };
      const problem = await owner.fails(api.orders.create, { body: orderBody({ customer }) });
      expect(problem.code).toBe('contact_required');
      await createOrder({ customer, status: 'draft' });
    });

    it('allows a second order on an account only when linked', async () => {
      const first = await createOrder();
      const { accountNumber } = first;
      const body = orderBody({ accountNumber });
      expect((await owner.fails(api.orders.create, { body })).code).toBe('duplicate_account');
      const linked = await createOrder({
        accountNumber,
        relatedOrderId: first.id,
        linkType: 'renewal',
      });
      expect(linked.isRenewal).toBe(true);
    });

    it('asks an admin who gets the credit when the login differs', async () => {
      await owner.ok(api.reference.addAgentAlias, {
        params: { id: otherAgentId },
        body: { system: 'oasys', alias: 'Other.Login' },
      });
      const order = await createOrder({ portalLogin: 'other.login' });
      expect(order).toMatchObject({ openExceptions: 1, agent: { id: agentId } });
      const settled = await owner.ok(
        api.orders.update,
        { params: { id: order.id }, body: { agentId: otherAgentId } },
        { version: order.version },
      );
      expect(settled).toMatchObject({ openExceptions: 0, attributionRule: 'manual' });
    });

    it('detects that someone else changed the order', async () => {
      const order = await createOrder();
      const request = { params: { id: order.id }, body: { installDate: addDays(today, 3) } };
      await owner.ok(api.orders.update, request, { version: order.version });
      const problem = await owner.fails(api.orders.update, request, { version: order.version });
      expect(problem.code).toBe('version_conflict');
      const missing = await owner.fails(api.orders.update, request);
      expect(missing.code).toBe('if_match_required');
    });

    it('pages through a filtered list without repeats', async () => {
      const customer = { type: 'person' as const, lastName: `Paging${provider}` };
      for (let day = 0; day < 5; day += 1) {
        await createOrder({ customer, status: 'draft', saleDate: addDays(today, -(day >> 1)) });
      }
      for (const sort of ['saleDate', '-saleDate', 'createdAt', '-createdAt'] as const) {
        const ids: string[] = [];
        let cursor: string | null | undefined;
        do {
          const page = await owner.ok(api.orders.list, {
            query: { search: `paging${provider}`, limit: 2, sort, ...(cursor && { cursor }) },
          });
          ids.push(...page.items.map((item) => item.id));
          cursor = page.nextCursor;
        } while (cursor);
        expect(ids).toHaveLength(5);
        expect(new Set(ids).size).toBe(5);
      }
      const bad = await owner.fails(api.orders.list, { query: { cursor: 'x' } });
      expect(bad.code).toBe('validation_failed');
    });

    it('reports each invalid field', async () => {
      const problem = await owner.fails(api.orders.create, {
        body: orderBody({ saleDate: '2026-02-30' }),
      });
      expect(problem.issues?.[0]?.path).toBe('saleDate');
      const phone = await owner.fails(api.orders.create, {
        body: orderBody({
          customer: { type: 'person', lastName: 'A', phone: '12', email: 'a@example.com' },
        }),
      });
      expect(phone.issues?.[0]?.path).toBe('phone');
    });

    it('refuses sign-in details in notes', async () => {
      const { id } = await createOrder();
      await owner.ok(api.orders.addNote, { params: { id }, body: { body: 'Call after 5' } });
      await owner.fails(api.orders.addNote, { params: { id }, body: { body: 'password: abc123' } });
    });

    it('answers a note in a thread one level deep, on the same order only', async () => {
      const { id } = await createOrder();
      const other = await createOrder();
      const params = { id };
      const root = await owner.ok(api.orders.addNote, { params, body: { body: 'Install moved?' } });
      const reply = await owner.ok(api.orders.addNote, {
        params,
        body: { body: 'Yes, to Friday', parentId: root.id },
      });
      const { items } = await owner.ok(api.orders.timeline, { params });
      const notes = items.filter((item) => item.kind === 'note');
      expect(notes.find((item) => item.id === root.id)?.parentId).toBeNull();
      expect(notes.find((item) => item.id === reply.id)?.parentId).toBe(root.id);
      expect(items.find((item) => item.kind === 'service')?.parentId).toBeNull();

      const deeper = await owner.fails(api.orders.addNote, {
        params,
        body: { body: 'Thanks', parentId: reply.id },
      });
      expect(deeper.issues?.[0]?.path).toBe('parentId');
      const elsewhere = await owner.fails(api.orders.addNote, {
        params: { id: other.id },
        body: { body: 'Wrong order', parentId: root.id },
      });
      expect(elsewhere.issues?.[0]?.path).toBe('parentId');
    });
  });

  it('reveals contact details only with permission, and audits it', async () => {
    const order = await createOrder();
    const params = { id: order.customer.id };
    expect((await dataEntry.fails(api.customers.reveal, { params })).code).toBe('forbidden');
    const contact = await owner.ok(api.customers.reveal, { params });
    expect(contact).toMatchObject({ phone: '+16045550123', email: 'jane@example.com' });
    const { items } = await auditor.ok(api.audit.list, {
      query: { entity: 'customer', entityId: params.id },
    });
    expect(items.map((item) => item.action)).toContain('customer.revealed');

    const customer = await owner.ok(api.customers.get, { params });
    expect(customer.phone).toBe('••• ••• 0123');
    await owner.ok(
      api.customers.update,
      { params, body: { lastName: 'Renamedperson' } },
      { version: customer.version },
    );
    const found = await owner.ok(api.orders.list, { query: { search: 'renamedperson' } });
    expect(found.items.map((item) => item.id)).toEqual([order.id]);
    await owner.ok(api.customers.list, { query: { search: 'renamed', phone: '604 555 0123' } });
  });

  it('finds late commission at night and lets people settle exceptions', async () => {
    const order = await install({ saleDate: addDays(today, -40) });
    await world.app.prisma.order.update({
      where: { id: order.id },
      data: { installDate: new Date(addDays(today, -35)) },
    });
    await world.runJobs();
    const late = await owner.ok(api.orders.get, { params: { id: order.id } });
    expect(late).toMatchObject({ commissionStatus: 'missing', openExceptions: 1 });
    await world.runJobs();

    const list = await owner.ok(api.exceptions.list, { query: { orderId: order.id } });
    const [exception] = list.items;
    if (!exception) throw new Error('No exception was opened');
    expect(exception.ruleCode).toBe('R4');
    const params = { id: exception.id };
    const options = { version: exception.version };
    await owner.fails(api.exceptions.update, { params, body: { status: 'resolved' } }, options);
    await owner.ok(
      api.exceptions.update,
      { params, body: { status: 'ignored', resolution: 'Known delay' } },
      options,
    );
    const summary = await owner.ok(api.exceptions.summary);
    expect(summary.items.every((item) => item.count > 0)).toBe(true);
    const aging = await owner.ok(api.reports.missingAging);
    expect(aging.items.find((item) => item.bucket === '31-60')?.missing).toBe(1);
  });

  it('manages agents, sources, products and policies', async () => {
    const agent = await owner.ok(api.reference.createAgent, {
      body: { code: 'NEWAGENT', displayName: 'New agent' },
    });
    const request = { params: { id: agent.id }, body: { displayName: 'Renamed' } };
    await owner.ok(api.reference.updateAgent, request, { version: agent.version });
    expect(
      (await owner.fails(api.reference.updateAgent, request, { version: agent.version })).code,
    ).toBe('version_conflict');
    const taken = await owner.fails(api.reference.createAgent, {
      body: { code: 'NEWAGENT', displayName: 'Again' },
    });
    expect(taken.code).toBe('already_exists');
    const source = await owner.ok(api.reference.createSource, {
      body: { code: 'WALK_IN', name: 'Walk-in' },
    });
    await owner.ok(
      api.reference.updateSource,
      { params: { id: source.id }, body: { name: 'Walk in' } },
      { version: source.version },
    );
    const product = await owner.ok(api.reference.createProduct, {
      body: { code: 'PHONE', name: 'Home phone', category: 'phone' },
    });
    const aliased = await owner.ok(api.reference.addProductAlias, {
      params: { id: product.id },
      body: { alias: 'home  phone' },
    });
    expect(aliased.aliases).toEqual(['HOME PHONE']);
    await owner.ok(
      api.reference.updateProduct,
      { params: { id: product.id }, body: { active: false } },
      { version: product.version },
    );

    const { items, currentVersion } = await owner.ok(api.policies.list);
    const config = items[0]?.config;
    if (!config) throw new Error('No policy');
    // The commission engine may already have saved its start date as a version of its own.
    const latest = Math.max(...items.map((item) => item.version));
    const body = { effectiveFrom: addDays(today, 30), config, reason: 'Test of a later change' };
    const past = { ...body, effectiveFrom: addDays(today, -1) };
    await owner.fails(api.policies.create, { body: past });
    expect((await owner.ok(api.policies.create, { body })).version).toBe(latest + 1);
    expect((await owner.ok(api.policies.list)).currentVersion).toBe(currentVersion);
  });

  it('reports figures and exports without contact details', async () => {
    await install({
      customer: {
        type: 'business',
        legalName: '=HYPERLINK("x") Inc',
        phone: '604-555-0199',
        email: 'office@example.com',
      },
    });
    const query = { from: addDays(today, -60), to: today };
    const { current, previous } = await finance.ok(api.reports.summary, { query });
    expect(current.orders).toBeGreaterThan(5);
    expect(current.paidAmountCents).toBe(0);
    expect(previous.orders).toBe(0);
    const daily = await finance.ok(api.reports.daily, { query });
    expect(daily.items).toHaveLength(61);
    expect(daily.items.reduce((sum, day) => sum + day.sold, 0)).toBe(current.orders);
    const statuses = await finance.ok(api.reports.statusCounts, { query });
    expect(statuses.items.reduce((sum, item) => sum + item.count, 0)).toBe(current.orders);
    for (const by of ['agent', 'source', 'product'] as const) {
      const { items } = await finance.ok(api.reports.breakdown, { query: { ...query, by } });
      expect(items.reduce((sum, item) => sum + item.orders, 0)).toBe(current.orders);
      for (const item of items) {
        expect(item.cancelRate).toBe(item.orders === 0 ? null : item.cancelled / item.orders);
        // Only installed orders count, so the rate never goes above 1.
        if (item.installed === 0) expect(item.clawbackRate).toBeNull();
        else expect(item.clawbackRate).toBeLessThanOrEqual(item.clawedBack / item.installed);
      }
      expect(items.reduce((sum, item) => sum + item.cancelled, 0)).toBe(current.cancelled);
    }
    const monthly = await finance.ok(api.reports.monthly, { query });
    expect(monthly.items.reduce((sum, row) => sum + row.orders, 0)).toBe(current.orders);
    expect(monthly.items.reduce((sum, row) => sum + row.installed, 0)).toBe(current.installed);
    for (const row of monthly.items) {
      expect(row.installRate).toBe(row.installed / row.orders);
    }

    // Each report downloads as CSV and Excel from the same rows, and each download is audited.
    const monthlyCsv = await finance.ok(api.reports.exportReport, {
      query: { ...query, report: 'monthly' },
    });
    expect(monthlyCsv.trim().split('\n')).toHaveLength(monthly.items.length + 1);
    expect(monthlyCsv).toContain('Month,Order type,Orders,Installed,Cancelled,Conversion');
    const breakdownXlsx = await finance.raw(
      toHttpRequest(api.reports.exportReportXlsx, {
        query: { ...query, report: 'breakdown', by: 'agent' },
      } as never),
    );
    expect(breakdownXlsx.status).toBe(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(new Uint8Array(breakdownXlsx.body as Buffer).buffer);
    const agentSheet = book.getWorksheet('By agent');
    expect(agentSheet?.getRow(1).getCell(1).value).toBe('Agent');
    expect(agentSheet?.getRow(1).getCell(9).value).toBe('Cancel rate');
    expect(
      await world.app.prisma.auditLog.count({
        where: { action: 'reports.exported', entityId: { in: ['monthly', 'breakdown'] } },
      }),
    ).toBe(2);
    const noGrouping = await finance.fails(api.reports.exportReport, {
      query: { ...query, report: 'breakdown' },
    });
    expect(noGrouping.code).toBe('validation_failed');
    expect(
      (await dataEntry.fails(api.reports.exportReport, { query: { ...query, report: 'daily' } }))
        .code,
    ).toBe('forbidden');
    await finance.fails(api.reports.daily, { query: { from: '1900-01-01', to: today } });

    const csv = await finance.ok(api.reports.exportOrders, { query: { saleFrom: today } });
    expect(csv).toContain('Order ID');
    expect(csv).toContain(`"'=HYPERLINK`);
    expect(csv).not.toMatch(/office@example|5550199/);

    const xlsx = await finance.raw(
      toHttpRequest(api.reports.exportOrdersXlsx, {
        query: { saleFrom: today, columns: ['saleDate', 'customer', 'openExceptions'] },
      } as never),
    );
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-disposition']).toContain('orders.xlsx');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(new Uint8Array(xlsx.body as Buffer).buffer);
    const sheet = workbook.getWorksheet('Orders');
    expect(sheet?.getRow(1).values).toEqual([
      undefined,
      'Sale date',
      'Customer',
      'Open exceptions',
    ]);
    const rows = sheet?.getRows(2, (sheet.rowCount ?? 1) - 1) ?? [];
    expect(rows.length).toBe(csv.trim().split('\n').length - 1);
    const named = rows.find((row) => String(row.getCell(2).value).startsWith('=HYPERLINK'));
    expect(named?.getCell(2).formula).toBeUndefined();
    expect(named?.getCell(1).value).toEqual(new Date(`${today}T00:00:00Z`));
    expect(typeof named?.getCell(3).value).toBe('number');
    const exports = await world.app.prisma.auditLog.count({
      where: { action: 'orders.exported', entityId: 'orders.xlsx' },
    });
    expect(exports).toBe(1);
    expect((await dataEntry.fails(api.reports.exportOrdersXlsx, { query: {} } as never)).code).toBe(
      'forbidden',
    );
  });

  it('marks deactivated products and agents "(inactive)" in reports', async () => {
    const product = await owner.ok(api.reference.createProduct, {
      body: { code: `RETIRED_${provider}`, name: `Retired plan ${provider}`, category: 'internet' },
    });
    await install({ lines: [{ productId: product.id }] });
    await owner.ok(
      api.reference.updateProduct,
      { params: { id: product.id }, body: { active: false } },
      { version: product.version },
    );
    const query = { from: addDays(today, -60), to: today };
    const { items } = await finance.ok(api.reports.breakdown, {
      query: { ...query, by: 'product' },
    });
    expect(items.find((row) => row.name === product.name)).toMatchObject({
      inactive: true,
      orders: 1,
    });
    const csv = await finance.ok(api.reports.exportReport, {
      query: { ...query, report: 'breakdown', by: 'product' },
    });
    expect(csv).toContain(`${product.name} (inactive)`);
  });

  it('shows metrics only with the token', async () => {
    const get = (authorization: string) =>
      world.app.nest.inject({ method: 'GET', url: '/metrics', headers: { authorization } });
    expect((await get('Bearer wrong')).statusCode).toBe(401);
    expect((await get('Bearer metrics-token-for-tests')).body).toContain(
      'http_request_duration_seconds',
    );
  });

  describe('order statuses', () => {
    const statusList = () => owner.ok(api.orderStatuses.list);
    const byCode = async (code: string) => {
      const found = (await statusList()).items.find((status) => status.code === code);
      if (!found) throw new Error(`No status ${code}`);
      return found;
    };

    it('starts with one status per stage and shows it on orders', async () => {
      const { items } = await statusList();
      expect(items.map((status) => status.code)).toEqual(
        expect.arrayContaining([
          'draft',
          'booked',
          'scheduled',
          'installed',
          'cancelled',
          'disconnected',
        ]),
      );
      const installed = await byCode('installed');
      expect(installed).toMatchObject({
        stage: 'installed',
        isDefault: true,
        isInstalled: true,
        isCancelled: false,
        isOpen: false,
      });
      expect(installed.next).toEqual([
        expect.objectContaining({ statusId: (await byCode('disconnected')).id }),
        { statusId: (await byCode('scheduled')).id, needsOverride: true },
      ]);
      const order = await createOrder();
      expect(order.status).toMatchObject({ code: 'booked', name: 'Booked' });
      expect(order.allowedStatuses.map((status) => status.code)).toEqual([
        'scheduled',
        'cancelled',
      ]);
    });

    it('moves between statuses of one stage without touching commission', async () => {
      const scheduled = await byCode('scheduled');
      const installed = await byCode('installed');
      const cancelled = await byCode('cancelled');
      const created = await owner.ok(api.orderStatuses.create, {
        body: { code: `tech_late_${provider}`, name: 'Tech rescheduled', stage: 'scheduled' },
      });
      expect(created).toMatchObject({ isOpen: true, isDefault: false, next: [] });
      await owner.ok(
        api.orderStatuses.update,
        {
          params: { id: scheduled.id },
          body: {
            next: [...scheduled.next, { statusId: created.id, needsOverride: false }],
          },
        },
        { version: scheduled.version },
      );
      const late = await owner.ok(
        api.orderStatuses.update,
        {
          params: { id: created.id },
          body: {
            next: [
              { statusId: installed.id, needsOverride: false },
              { statusId: cancelled.id, needsOverride: false },
            ],
          },
        },
        { version: created.version },
      );
      expect(late.next).toHaveLength(2);

      const { id } = await createOrder();
      await move(id, 'scheduled', { installDate: today });
      const params = { id };
      const moved = await owner.ok(api.orders.transition, {
        params,
        body: { toStatusId: created.id },
      });
      expect(moved).toMatchObject({
        serviceStatus: 'scheduled',
        commissionStatus: 'not_due',
        status: { id: created.id, name: 'Tech rescheduled' },
      });
      const done = await owner.ok(api.orders.transition, {
        params,
        body: { toStatusId: installed.id },
      });
      expect(done).toMatchObject({ serviceStatus: 'installed', commissionStatus: 'expected' });

      const { items } = await owner.ok(api.orders.timeline, { params });
      expect(
        items.filter((item) => item.kind === 'service').map((item) => [item.from, item.toName]),
      ).toEqual([
        ['scheduled', 'Installed'],
        ['scheduled', 'Tech rescheduled'],
        ['booked', 'Scheduled'],
        [null, 'Booked'],
      ]);
      const listed = await owner.ok(api.orders.list, { query: { statusId: installed.id } });
      expect(listed.items.some((order) => order.id === id)).toBe(true);
      const csv = await owner.raw(toHttpRequest(api.reports.exportOrders, { query: {} } as never));
      expect(String(csv.body).split('\n')[0]).toContain('Status');
      const changed = await byCode('scheduled');
      await owner.ok(
        api.orderStatuses.update,
        { params: { id: scheduled.id }, body: { next: scheduled.next } },
        { version: changed.version },
      );
    });

    it('refuses steps and changes that would break the line', async () => {
      const draft = await byCode('draft');
      const installed = await byCode('installed');
      const booked = await byCode('booked');
      const backwards = await owner.fails(
        api.orderStatuses.update,
        {
          params: { id: installed.id },
          body: { next: [{ statusId: draft.id, needsOverride: false }] },
        },
        { version: installed.version },
      );
      expect(backwards.code).toBe('step_needs_override');
      const itself = await owner.fails(
        api.orderStatuses.update,
        {
          params: { id: draft.id },
          body: { next: [{ statusId: draft.id, needsOverride: false }] },
        },
        { version: draft.version },
      );
      expect(itself.code).toBe('validation_failed');
      const off = await owner.fails(
        api.orderStatuses.update,
        { params: { id: booked.id }, body: { active: false } },
        { version: booked.version },
      );
      expect(off.code).toBe('status_is_default');
      const stale = await owner.fails(
        api.orderStatuses.update,
        { params: { id: booked.id }, body: { name: 'Sold' } },
        { version: booked.version - 1 },
      );
      expect(stale.code).toBe('version_conflict');

      const { id } = await createOrder();
      const skip = await owner.fails(api.orders.transition, {
        params: { id },
        body: { toStatusId: installed.id },
      });
      expect(skip.code).toBe('transition_not_allowed');
      const unknown = await owner.fails(api.orders.transition, {
        params: { id },
        body: { toStatusId: missingId },
      });
      expect(unknown.code).toBe('invalid_reference');
      const both = await owner.fails(api.orders.transition, {
        params: { id },
        body: { to: 'cancelled', toStatusId: installed.id },
      });
      expect(both.code).toBe('validation_failed');
    });

    it('re-opens an install only with override and a reason', async () => {
      const scheduled = await byCode('scheduled');
      const order = await install();
      const params = { id: order.id };
      const plain = await owner.fails(api.orders.transition, {
        params,
        body: { toStatusId: scheduled.id },
      });
      expect(plain.code).toBe('transition_not_allowed');
      const reopened = await owner.ok(api.orders.transition, {
        params,
        body: { toStatusId: scheduled.id, force: true, reason: 'The install failed on site' },
      });
      expect(reopened).toMatchObject({ serviceStatus: 'scheduled', status: { code: 'scheduled' } });
    });

    it('lands stage-only requests on the stage default', async () => {
      const original = await byCode('cancelled');
      const replacement = await owner.ok(api.orderStatuses.create, {
        body: { code: `lost_${provider}`, name: 'Lost', stage: 'cancelled', tone: 'critical' },
      });
      await owner.ok(
        api.orderStatuses.update,
        { params: { id: replacement.id }, body: { isDefault: true } },
        { version: replacement.version },
      );
      expect((await byCode('cancelled')).isDefault).toBe(false);
      // No step leads to the new default yet, so the configured step to "Cancelled" is taken.
      const first = await createOrder();
      expect((await move(first.id, 'cancelled')).status.code).toBe('cancelled');
      const booked = await byCode('booked');
      await owner.ok(
        api.orderStatuses.update,
        {
          params: { id: booked.id },
          body: { next: [...booked.next, { statusId: replacement.id, needsOverride: false }] },
        },
        { version: booked.version },
      );
      const second = await createOrder();
      expect((await move(second.id, 'cancelled')).status.code).toBe(`lost_${provider}`);

      const back = await byCode('cancelled');
      await owner.ok(
        api.orderStatuses.update,
        { params: { id: original.id }, body: { isDefault: true } },
        { version: back.version },
      );
      expect((await byCode(`lost_${provider}`)).isDefault).toBe(false);
      const restored = await byCode('booked');
      await owner.ok(
        api.orderStatuses.update,
        { params: { id: restored.id }, body: { next: booked.next } },
        { version: restored.version },
      );
    });

    it('repeats a status change once for the same key', async () => {
      const cancelled = await byCode('cancelled');
      const { id } = await createOrder();
      const options = { idempotencyKey: `status-${provider}` };
      const request = { params: { id }, body: { toStatusId: cancelled.id } };
      await owner.ok(api.orders.transition, request, options);
      await owner.ok(api.orders.transition, request, options);
      const other = { params: { id }, body: { toStatusId: (await byCode('booked')).id } };
      expect((await owner.fails(api.orders.transition, other, options)).code).toBe(
        'idempotency_key_reused',
      );
    });

    it('forces a step to a hidden status', async () => {
      const hidden = await owner.ok(api.orderStatuses.create, {
        body: { code: `old_cancel_${provider}`, name: 'Old cancel', stage: 'cancelled' },
      });
      await owner.ok(
        api.orderStatuses.update,
        { params: { id: hidden.id }, body: { active: false } },
        { version: hidden.version },
      );
      const { id } = await createOrder();
      const plain = await owner.fails(api.orders.transition, {
        params: { id },
        body: { toStatusId: hidden.id },
      });
      expect(plain.code).toBe('transition_not_allowed');
      const forced = await owner.ok(api.orders.transition, {
        params: { id },
        body: { toStatusId: hidden.id, force: true, reason: 'Closing with the old label' },
      });
      expect(forced).toMatchObject({ serviceStatus: 'cancelled', commissionStatus: 'void' });
    });

    it('trusts the stage when a status disagrees with it', async () => {
      const booked = await byCode('booked');
      const installed = await byCode('installed');
      const { id } = await createOrder();
      await move(id, 'scheduled', { installDate: today });
      // As an older release would leave it: the stage moved, the status did not.
      await world.app.prisma.order.update({ where: { id }, data: { statusId: booked.id } });
      const read = await owner.ok(api.orders.get, { params: { id } });
      expect(read.status.code).toBe('scheduled');
      const done = await owner.ok(api.orders.transition, {
        params: { id },
        body: { toStatusId: installed.id },
      });
      expect(done).toMatchObject({ serviceStatus: 'installed', commissionStatus: 'expected' });
      await world.app.prisma.order.update({ where: { id }, data: { statusId: booked.id } });
      await world.runJobs();
      const stored = await world.app.prisma.order.findUniqueOrThrow({ where: { id } });
      expect(stored.statusId).toBe(installed.id);
    });

    it('gives orders saved before statuses existed their stage default', async () => {
      const order = await install();
      await world.app.prisma.order.update({ where: { id: order.id }, data: { statusId: null } });
      const before = await owner.ok(api.orders.get, { params: { id: order.id } });
      expect(before.status).toMatchObject({ id: (await byCode('installed')).id });
      expect(before.allowedStatuses.map((status) => status.code)).toContain('disconnected');
      await world.runJobs();
      const after = await owner.ok(api.orders.get, { params: { id: order.id } });
      expect(after.status).toMatchObject({ id: (await byCode('installed')).id });
    });

    it('lets only reference managers change statuses', async () => {
      const problem = await dataEntry.fails(api.orderStatuses.create, {
        body: { code: 'nope', name: 'Nope', stage: 'draft' },
      });
      expect(problem.code).toBe('forbidden');
      const draft = await byCode('draft');
      const edit = await dataEntry.fails(
        api.orderStatuses.update,
        { params: { id: draft.id }, body: { name: 'Nope' } },
        { version: draft.version },
      );
      expect(edit.code).toBe('forbidden');
      expect((await dataEntry.ok(api.orderStatuses.list)).items.length).toBeGreaterThan(5);
    });
  });

  describe('order board', () => {
    const statusByStage = async (stage: string) => {
      const { items } = await owner.ok(api.orderStatuses.list);
      const found = items.find((status) => status.stage === stage && status.isDefault);
      if (!found) throw new Error(`no default status for ${stage}`);
      return found;
    };

    const homeLines = async () => {
      const { items } = await owner.ok(api.reference.products);
      const home = items.find((product) => product.category === 'internet');
      if (!home) throw new Error('no internet product');
      return [{ productId: home.id }];
    };

    it('finds orders by phone in any format and by email, for users who may see them', async () => {
      const suffix = provider === 'mysql' ? '88' : '77';
      const email = `findme-${provider}@example.test`;
      const order = await createOrder({
        customer: {
          type: 'person',
          firstName: 'Searchable',
          lastName: 'Person',
          phone: `604-555-01${suffix}`,
          email,
        },
      });
      const ids = async (search: string, client = owner) =>
        (await client.ok(api.orders.list, { query: { search, limit: 200 } })).items.map(
          (item) => item.id,
        );
      expect(await ids(`(604) 555-01${suffix}`)).toContain(order.id);
      expect(await ids(`+1 604 555 01${suffix}`)).toContain(order.id);
      expect(await ids(`findme-${provider}@`)).toContain(order.id);
      expect(await ids(email.toUpperCase())).toContain(order.id);
      // Each find by contact is audited without the search text.
      const searched = await world.app.prisma.auditLog.findMany({
        where: { action: 'orders.contact_searched', entityId: order.id },
        select: { diff: true },
      });
      expect(searched.map((entry) => JSON.stringify(entry.diff)).sort()).toEqual([
        '{"by":"email"}',
        '{"by":"email"}',
        '{"by":"phone"}',
        '{"by":"phone"}',
      ]);
      // Contact details are masked for data entry, so a match would reveal them.
      expect(await ids(`604555 01${suffix}`, dataEntry)).not.toContain(order.id);
      expect(await ids(email, dataEntry)).not.toContain(order.id);
      // The account number stays searchable for everyone.
      expect(await ids(order.accountNumber ?? '', dataEntry)).toContain(order.id);
    });

    it('sorts by install date, with orders not yet scheduled last, across pages', async () => {
      const marker = `Sortable${provider}`;
      const customer = {
        type: 'person',
        firstName: marker,
        lastName: 'Order',
        phone: '604-555-0123',
        email: 'jane@example.com',
      };
      const made: string[] = [];
      for (const installDate of [null, '2030-01-03', '2030-01-01', null, '2030-01-02']) {
        const { id } = await createOrder({ customer, ...(installDate && { installDate }) });
        made.push(id);
      }
      const walk = async (sort: 'installDate' | '-installDate') => {
        const seen: (string | null)[] = [];
        let cursor: string | undefined;
        do {
          const page = await owner.ok(api.orders.list, {
            query: { search: marker.toLowerCase(), sort, limit: 2, ...(cursor && { cursor }) },
          });
          seen.push(...page.items.map((item) => item.installDate));
          cursor = page.nextCursor ?? undefined;
        } while (cursor);
        return seen;
      };
      expect(await walk('installDate')).toEqual([
        '2030-01-01',
        '2030-01-02',
        '2030-01-03',
        null,
        null,
      ]);
      expect(await walk('-installDate')).toEqual([
        '2030-01-03',
        '2030-01-02',
        '2030-01-01',
        null,
        null,
      ]);
      expect(made).toHaveLength(5);
    });

    it('infers the order type, keeps a chosen one, and filters by it', async () => {
      const lines = await homeLines();
      expect((await createOrder()).orderType).toBe('5g');
      const inferred = await createOrder({ lines });
      expect(inferred.orderType).toBe('residential');
      const business = await createOrder({
        customer: {
          type: 'business',
          legalName: 'Acme Holdings Inc',
          phone: '604-555-0123',
          email: 'ops@example.com',
        },
      });
      expect(business.orderType).toBe('business');
      const mobile = await createOrder({ orderType: 'mobile' });
      expect(mobile.orderType).toBe('mobile');

      const changed = await owner.ok(
        api.orders.update,
        { params: { id: inferred.id }, body: { orderType: '5g' } },
        { version: inferred.version },
      );
      expect(changed.orderType).toBe('5g');

      const { items } = await owner.ok(api.orders.list, {
        query: { orderType: 'mobile', limit: 200 },
      });
      expect(items.map((order) => order.id)).toContain(mobile.id);
      expect(items.every((order) => order.orderType === 'mobile')).toBe(true);
    });

    it('fills the type of older orders without moving "last changed"', async () => {
      const order = await createOrder({ lines: await homeLines() });
      const before = await world.app.prisma.order.update({
        where: { id: order.id },
        data: { orderType: null },
        select: { updatedAt: true },
      });
      await world.runJobs();
      const after = await world.app.prisma.order.findUniqueOrThrow({
        where: { id: order.id },
        select: { orderType: true, updatedAt: true },
      });
      expect(after.orderType).toBe('residential');
      expect(after.updatedAt.toISOString()).toBe(before.updatedAt.toISOString());
    });

    it('saves a second order on an account with a reason, and keeps it for review', async () => {
      const first = await createOrder();
      const body = orderBody({
        accountNumber: first.accountNumber,
        duplicateReason: 'Second line at the same home',
      });
      const refused = await dataEntry.fails(api.orders.create, { body });
      expect(refused.code).toBe('forbidden');

      const second = await owner.ok(api.orders.create, { body });
      expect(second.accountNumber).toBe(first.accountNumber);
      const { items } = await owner.ok(api.exceptions.list, { query: { orderId: second.id } });
      expect(items.map((exception) => exception.ruleCode)).toContain('R7');
      const audit = await world.app.prisma.auditLog.findFirstOrThrow({
        where: { entityId: second.id, action: 'order.created' },
        select: { diff: true },
      });
      expect(JSON.stringify(audit.diff)).toContain('Second line at the same home');
    });

    it('counts the orders that match the filters', async () => {
      const agent = (
        await owner.ok(api.reference.createAgent, {
          body: { code: `COUNT${provider === 'mysql' ? 'M' : 'P'}`, displayName: 'Count Agent' },
        })
      ).id;
      await createOrder({ agentId: agent });
      await install({ agentId: agent });
      const cancelled = await createOrder({ agentId: agent });
      await move(cancelled.id, 'cancelled', { reason: 'Customer changed their mind' });

      const counts = await owner.ok(api.orders.counts, { query: { agentId: agent } });
      expect(counts).toEqual({ total: 3, open: 1, installed: 1, cancelled: 1 });
    });

    it('lists the installs in a range and those past due', async () => {
      const tomorrow = addDays(today, 1);
      const due = await createOrder();
      await move(due.id, 'scheduled', { installDate: tomorrow });
      const late = await createOrder({ saleDate: addDays(today, -10) });
      await move(late.id, 'scheduled', { installDate: addDays(today, -2) });
      const done = await install();

      const board = await owner.ok(api.orders.installBoard, {
        query: { from: tomorrow, to: tomorrow },
      });
      expect(board.today).toBe(today);
      expect(board.items.map((order) => order.id)).toContain(due.id);
      expect(board.items.every((order) => order.installDate === tomorrow)).toBe(true);
      expect(board.pastDue.map((order) => order.id)).toContain(late.id);
      expect(board.pastDue.map((order) => order.id)).not.toContain(done.id);

      const tooLong = await owner.raw(
        toHttpRequest(api.orders.installBoard, {
          query: { from: today, to: addDays(today, 40) },
        } as never),
      );
      expect(tooLong.status).toBe(400);
    });

    it('changes many orders, reporting each one, and repeats once for the same key', async () => {
      const [a, b] = [await createOrder(), await createOrder()];
      const scheduled = await statusByStage('scheduled');
      const date = addDays(today, 3);
      const body = {
        orderIds: [a.id, b.id, missingId],
        change: { kind: 'status' as const, toStatusId: scheduled.id, installDate: date },
      };
      const result = await owner.ok(
        api.orders.bulk,
        { body },
        { idempotencyKey: `bulk-${provider}` },
      );
      expect(result).toMatchObject({ succeeded: 2, failed: 1 });
      expect(result.results.find((row) => row.orderId === missingId)).toMatchObject({
        ok: false,
        code: 'not_found',
      });
      const again = await owner.ok(
        api.orders.bulk,
        { body },
        { idempotencyKey: `bulk-${provider}` },
      );
      const reused = await owner.fails(
        api.orders.bulk,
        { body: { ...body, orderIds: [a.id] } },
        { idempotencyKey: `bulk-${provider}` },
      );
      expect(reused.code).toBe('idempotency_key_reused');
      expect(again).toEqual(result);
      const events = await world.app.prisma.serviceEvent.count({
        where: { orderId: a.id, toStatus: 'scheduled' },
      });
      expect(events).toBe(1);

      const dateBody = {
        orderIds: [a.id, b.id],
        change: { kind: 'installDate' as const, installDate: addDays(today, 4) },
      };
      const dateKey = { idempotencyKey: `bulk-date-${provider}` };
      const moved = await owner.ok(api.orders.bulk, { body: dateBody }, dateKey);
      expect(moved.succeeded).toBe(2);
      const detail = await owner.ok(api.orders.get, { params: { id: a.id } });
      expect(detail.installDate).toBe(addDays(today, 4));
      // A late retry of the same request must not undo a change made since.
      await owner.ok(
        api.orders.update,
        { params: { id: a.id }, body: { installDate: addDays(today, 5) } },
        { version: detail.version },
      );
      expect(await owner.ok(api.orders.bulk, { body: dateBody }, dateKey)).toEqual(moved);
      const later = await owner.ok(api.orders.get, { params: { id: a.id } });
      expect(later.installDate).toBe(addDays(today, 5));

      const employee = await world.createUser('employee');
      const assigned = await owner.ok(api.orders.bulk, {
        body: { orderIds: [a.id], change: { kind: 'assign', assignedEmployeeId: employee.id } },
      });
      expect(assigned.succeeded).toBe(1);

      const refused = await auditor.fails(api.orders.bulk, {
        body: { orderIds: [a.id], change: { kind: 'installDate', installDate: null } },
      });
      expect(refused.code).toBe('forbidden');
    });

    it('keeps saved views to their owner and never saves search text', async () => {
      const view = await owner.ok(api.savedViews.create, {
        body: { page: 'orders', name: 'Open in Alberta', query: 'province=AB' },
      });
      const clash = await owner.fails(api.savedViews.create, {
        body: { page: 'orders', name: 'Open in Alberta', query: 'province=BC' },
      });
      expect(clash.code).toBe('already_exists');
      for (const query of ['search=Jane', '%73earch=Jane', 'province=Jane Doe', 'note=Jane']) {
        const refused = await owner.raw(
          toHttpRequest(api.savedViews.create, {
            body: { page: 'orders', name: 'Named', query },
          } as never),
        );
        expect(refused.status, query).toBe(400);
      }
      const normal = await owner.ok(api.savedViews.create, {
        body: { page: 'installs', name: 'Week by agent', query: 'group=agent&range=week' },
      });
      expect(normal.query).toBe('group=agent&range=week');
      const wrongPage = await owner.fails(
        api.savedViews.update,
        { params: { id: normal.id }, body: { query: 'province=AB' } },
        { version: normal.version },
      );
      expect(wrongPage.code).toBe('validation_failed');

      const other = await dataEntry.ok(api.savedViews.list, { query: { page: 'orders' } });
      expect(other.items.map((item) => item.id)).not.toContain(view.id);
      const hidden = await dataEntry.fails(
        api.savedViews.update,
        { params: { id: view.id }, body: { name: 'Mine now' } },
        { version: view.version },
      );
      expect(hidden.code).toBe('not_found');

      await owner.ok(
        api.savedViews.update,
        { params: { id: view.id }, body: { removed: true } },
        { version: view.version },
      );
      const mine = await owner.ok(api.savedViews.list, { query: { page: 'orders' } });
      expect(mine.items.map((item) => item.id)).not.toContain(view.id);
      await owner.ok(api.savedViews.create, {
        body: { page: 'orders', name: 'Open in Alberta', query: 'province=AB' },
      });
    });

    it('exports only the chosen columns, in their order', async () => {
      await createOrder();
      const csv = await owner.ok(api.reports.exportOrders, {
        query: { saleFrom: today, columns: 'orderType,agent' },
      });
      const header = String(csv)
        .split('\n')[0]
        ?.replace(/^\uFEFF/, '')
        .trim();
      expect(header).toBe('Order type,Agent');
    });
  });

  describe('ownership scope', () => {
    let agentA = '';
    let agentB = '';
    let agentClient: Client;
    let orderOfB = '';
    let customerOfB = '';

    beforeAll(async () => {
      const suffix = provider === 'mysql' ? 'M' : 'P';
      const addAgent = async (code: string) =>
        (
          await owner.ok(api.reference.createAgent, {
            body: { code: `${code}${suffix}`, displayName: `Scope ${code}` },
          })
        ).id;
      agentA = await addAgent('SCOPEA');
      agentB = await addAgent('SCOPEB');
      agentClient = await world.as('agent', { agentId: agentA });
      const order = await createOrder({ agentId: agentB });
      orderOfB = order.id;
      customerOfB = order.customer.id;
    });

    it('keeps an agent to their own orders everywhere', async () => {
      const me = await agentClient.ok(api.auth.me);
      expect(me).toMatchObject({ agentId: agentA, orderScope: 'own' });

      const own = await agentClient.ok(api.orders.create, {
        body: orderBody({ agentId: undefined }),
      });
      expect(own.agent.id).toBe(agentA);
      const forOther = await agentClient.fails(api.orders.create, {
        body: orderBody({ agentId: agentB }),
      });
      expect(forOther.code).toBe('forbidden');

      const { items } = await agentClient.ok(api.orders.list, { query: { limit: 200 } });
      expect(items.map((item) => item.id)).toEqual([own.id]);

      const params = { id: orderOfB };
      for (const problem of [
        await agentClient.fails(api.orders.get, { params }),
        await agentClient.fails(api.orders.timeline, { params }),
        await agentClient.fails(api.orders.addNote, { params, body: { body: 'Hello' } }),
        await agentClient.fails(api.orders.update, { params, body: {} }, { version: 1 }),
        await agentClient.fails(api.customers.get, { params: { id: customerOfB } }),
        await agentClient.fails(api.customers.reveal, { params: { id: customerOfB } }),
        await agentClient.fails(api.agentPay.statement, {
          params: { id: agentB },
          query: { from: today.slice(0, 7), to: today.slice(0, 7) },
        }),
      ]) {
        expect(problem.code).toBe('not_found');
      }
      const customers = await agentClient.ok(api.customers.list, { query: { limit: 200 } });
      expect(customers.items.map((customer) => customer.id)).toEqual([own.customer.id]);
      expect(customers.items[0]?.orderCount).toBe(1);

      const agents = await agentClient.ok(api.reference.agents);
      expect(agents.items.map((agent) => agent.id)).toEqual([agentA]);
      await agentClient.ok(api.agentPay.statement, {
        params: { id: agentA },
        query: { from: today.slice(0, 7), to: today.slice(0, 7) },
      });

      const query = { from: addDays(today, -60), to: today };
      const { current } = await agentClient.ok(api.reports.summary, { query });
      expect(current.orders).toBe(1);
      expect(current.paidAmountCents).toBeNull();
      const breakdown = await agentClient.ok(api.reports.breakdown, {
        query: { ...query, by: 'agent' },
      });
      expect(breakdown.items.map((row) => row.name)).toEqual(['Scope SCOPEA']);
      // The new reports and the dashboard counts stay within the agent's own orders too.
      const monthly = await agentClient.ok(api.reports.monthly, { query });
      expect(monthly.items.reduce((sum, row) => sum + row.orders, 0)).toBe(1);
      const byProduct = await agentClient.ok(api.reports.breakdown, {
        query: { ...query, by: 'product' },
      });
      expect(byProduct.items.reduce((sum, row) => sum + row.orders, 0)).toBeGreaterThan(0);
      const counts = await agentClient.ok(api.orders.installCounts);
      const board = await agentClient.ok(api.orders.installBoard, {
        query: { from: counts.today, to: counts.today },
      });
      expect(counts.todayCount).toBe(board.total);
      expect(counts.pastDue).toBe(board.pastDueTotal);
      const csv = await agentClient.ok(api.reports.exportOrders, { query: {} });
      expect(csv).toContain(own.id);
      expect(csv).not.toContain(orderOfB);
    });

    it('shows an agent login without an agent no order at all', async () => {
      const unlinked = await world.as('agent');
      expect((await unlinked.ok(api.orders.list)).items).toEqual([]);
      expect((await unlinked.fails(api.orders.get, { params: { id: orderOfB } })).code).toBe(
        'not_found',
      );
      expect((await unlinked.ok(api.reference.agents)).items).toEqual([]);
      const created = await unlinked.fails(api.orders.create, {
        body: orderBody({ agentId: undefined }),
      });
      expect(created.code).toBe('forbidden');
    });

    it('refuses an agent status changes and reassignment', async () => {
      const own = await agentClient.ok(api.orders.create, {
        body: orderBody({ agentId: undefined }),
      });
      const transition = await agentClient.raw({
        method: 'POST',
        url: `/orders/${own.id}/transitions`,
        headers: { 'content-type': 'application/json', 'idempotency-key': `scope-${own.id}` },
        body: JSON.stringify({ to: 'scheduled', installDate: today }),
      });
      expect(transition.status).toBe(403);
      const reassign = await agentClient.fails(
        api.orders.update,
        { params: { id: own.id }, body: { agentId: agentB } },
        { version: own.version },
      );
      expect(reassign.code).toBe('forbidden');
      const confirm = await agentClient.fails(
        api.orders.update,
        { params: { id: own.id }, body: { confirmAgent: true } },
        { version: own.version },
      );
      expect(confirm.code).toBe('forbidden');
      const payCsv = await agentClient.raw({
        method: 'GET',
        url: `/agent-pay.csv?month=${today.slice(0, 7)}`,
      });
      expect(payCsv.status).toBe(403);
      const edited = await agentClient.ok(
        api.orders.update,
        { params: { id: own.id }, body: { installDate: addDays(today, 3) } },
        { version: own.version },
      );
      expect(edited.installDate).toBe(addDays(today, 3));
    });

    it('shows an assigned employee only the orders assigned to them', async () => {
      const employee = await world.createUser('employee', { access: { orderScope: 'assigned' } });
      const client = world.client();
      await client.ok(api.auth.signIn, { body: { email: employee.email, password: PASSWORD } });
      const assigned = await createOrder({ assignedEmployeeId: employee.id });
      expect(assigned.assignedEmployee?.id).toBe(employee.id);
      const own = await client.ok(api.orders.create, { body: orderBody() });
      expect(own.assignedEmployee?.id).toBe(employee.id);

      const { items } = await client.ok(api.orders.list, { query: { limit: 200 } });
      expect(items.map((item) => item.id).sort()).toEqual([assigned.id, own.id].sort());
      expect((await client.fails(api.orders.get, { params: { id: orderOfB } })).code).toBe(
        'not_found',
      );
      const moved = await client.ok(api.orders.transition, {
        params: { id: assigned.id },
        body: { to: 'scheduled', installDate: today },
      });
      expect(moved.serviceStatus).toBe('scheduled');
      const { permissions } = await client.ok(api.auth.me);
      expect(permissions).not.toContain('imports.upload');
      const people = await client.ok(api.users.assignable);
      const ids = people.items.map((person) => person.id);
      expect(ids).toContain(employee.id);
      const agentC = await owner.ok(api.reference.createAgent, {
        body: { code: `SCOPEC${provider === 'mysql' ? 'M' : 'P'}`, displayName: 'Scope SCOPEC' },
      });
      const agentLogin = await world.createUser('agent', { agentId: agentC.id });
      expect(ids).not.toContain(agentLogin.id);
      const toAgent = await owner.fails(api.orders.create, {
        body: orderBody({ assignedEmployeeId: agentLogin.id }),
      });
      expect(toAgent.code).toBe('invalid_reference');
      expect((await agentClient.fails(api.users.assignable)).code).toBe('forbidden');
    });

    it('limits counts, the install board and bulk changes to what the user may see', async () => {
      const employee = await world.createUser('employee', {
        access: { orderScope: 'assigned', canChangeStatus: false },
      });
      const client = world.client();
      await client.ok(api.auth.signIn, { body: { email: employee.email, password: PASSWORD } });
      const tomorrow = addDays(today, 1);
      const mine = await createOrder({ assignedEmployeeId: employee.id });
      await move(mine.id, 'scheduled', { installDate: tomorrow });
      await move(orderOfB, 'scheduled', { installDate: tomorrow });

      const counts = await client.ok(api.orders.counts, { query: {} });
      expect(counts).toMatchObject({ total: 1, open: 1 });
      const board = await client.ok(api.orders.installBoard, {
        query: { from: tomorrow, to: tomorrow },
      });
      expect(board.items.map((order) => order.id)).toEqual([mine.id]);
      expect(board.total).toBe(1);

      const moved = await client.ok(api.orders.bulk, {
        body: {
          orderIds: [mine.id, orderOfB],
          change: { kind: 'installDate', installDate: addDays(today, 2) },
        },
      });
      expect(moved.results).toEqual([
        { orderId: mine.id, ok: true, code: null, message: null },
        expect.objectContaining({ orderId: orderOfB, ok: false, code: 'not_found' }),
      ]);
      const { items } = await owner.ok(api.orderStatuses.list);
      const installed = items.find((status) => status.stage === 'installed' && status.isDefault);
      const refused = await client.fails(api.orders.bulk, {
        body: { orderIds: [mine.id], change: { kind: 'status', toStatusId: installed?.id ?? '' } },
      });
      expect(refused.code).toBe('forbidden');
    });

    it('keeps agent pay to the linked agent when the scope is narrowed', async () => {
      const client = await world.as('employee', {
        access: { orderScope: 'assigned', canViewCommission: true },
      });
      const { permissions } = await client.ok(api.auth.me);
      expect(permissions).toContain('commission.view_own');
      expect(permissions).not.toContain('payouts.view');
      const month = today.slice(0, 7);
      const statement = await client.fails(api.agentPay.statement, {
        params: { id: agentA },
        query: { from: month, to: month },
      });
      expect(statement.code).toBe('not_found');
      await client.fails(api.agentPay.summary, { query: { month } });
    });

    it('hides commission from an employee unless their setting shows it', async () => {
      const query = { from: addDays(today, -60), to: today };
      const hidden = await world.as('employee');
      const me = await hidden.ok(api.auth.me);
      expect(me.permissions).not.toContain('payouts.view');
      expect(me.orderScope).toBe('all');
      await hidden.fails(api.agentPay.summary, { query: { month: today.slice(0, 7) } });
      expect((await hidden.ok(api.reports.summary, { query })).current.paidAmountCents).toBeNull();

      const shown = await world.as('employee', { access: { canViewCommission: true } });
      const { permissions } = await shown.ok(api.auth.me);
      expect(permissions).toContain('commission.view_own');
      expect(permissions).not.toContain('commission.view_dealer');
      await shown.ok(api.agentPay.summary, { query: { month: today.slice(0, 7) } });
      expect((await shown.ok(api.reports.summary, { query })).current.paidAmountCents).toBeNull();
    });

    it('links one login to an agent and keeps history after deactivation', async () => {
      const { user, temporaryPassword } = await owner.ok(api.users.create, {
        body: {
          email: `agent-b-${provider}@example.com`,
          displayName: 'Agent B',
          roles: ['agent'],
          agentId: agentB,
          access: { canExport: false },
        },
      });
      expect(user.agent?.id).toBe(agentB);
      expect(user.access).toEqual({
        orderScope: null,
        canViewCommission: null,
        canChangeStatus: null,
        canExport: false,
        canViewLeads: null,
      });
      const second = await owner.fails(api.users.create, {
        body: {
          email: `agent-b2-${provider}@example.com`,
          displayName: 'Agent B again',
          roles: ['agent'],
          agentId: agentB,
        },
      });
      expect(second.code).toBe('already_exists');
      const roles = await owner.ok(api.users.roles);
      expect(roles.items.find((role) => role.code === 'agent')).toMatchObject({
        orderScope: 'own',
        showsCommission: true,
      });

      const client = world.client();
      await client.ok(api.auth.signIn, {
        body: { email: user.email, password: temporaryPassword },
      });
      await client.ok(api.auth.changePassword, {
        body: { currentPassword: temporaryPassword, newPassword: PASSWORD },
      });
      const { permissions } = await client.ok(api.auth.me);
      expect(permissions).not.toContain('reports.export');
      expect((await client.ok(api.orders.get, { params: { id: orderOfB } })).id).toBe(orderOfB);

      const listed = await owner.ok(api.users.list, { query: { limit: 200 } });
      const current = listed.items.find((item) => item.id === user.id);
      await owner.ok(
        api.users.update,
        { params: { id: user.id }, body: { active: false } },
        { version: current?.version ?? 0 },
      );
      const again = await client.fails(api.orders.list);
      expect(again.code).toBe('not_signed_in');
      const refused = await world
        .client()
        .fails(api.auth.signIn, { body: { email: user.email, password: PASSWORD } });
      expect(refused.code).toBe('invalid_credentials');
      expect((await owner.ok(api.orders.get, { params: { id: orderOfB } })).agent.id).toBe(agentB);
    });
  });

  describe('agent pay', () => {
    const month = today.slice(0, 7);
    let payAgentId: string;
    let orderId: string;
    const rows = async () =>
      (await owner.ok(api.agentPay.summary, { query: { month } })).items.find(
        (item) => item.agent.id === payAgentId,
      );

    beforeAll(async () => {
      const agent = await owner.ok(api.reference.createAgent, {
        body: { code: 'PAYTEST', displayName: 'Pay Test' },
      });
      payAgentId = agent.id;
    });

    const agentLines = (id: string) =>
      owner.ok(api.commission.lines, { query: { layer: 'agent', orderId: id, limit: 50 } });
    const preview = (client = owner) =>
      client.ok(api.commission.recalculate, { params: { month }, body: {} });

    it('writes a $0 line flagged "rate missing" when no rate is set', async () => {
      ({ id: orderId } = await install({ agentId: payAgentId }));
      await world.runJobs();
      expect((await agentLines(orderId)).items).toMatchObject([
        { kind: 'earn', amountCents: 0, rateMissing: true, rateCents: 0, month, reversed: false },
      ]);
      const summary = await owner.ok(api.agentPay.summary, { query: { month } });
      expect(summary.rateMissingLines).toBeGreaterThanOrEqual(1);
      expect(await rows()).toMatchObject({ earnedOrders: 1, earnedCents: 0, closingCents: 0 });
    });

    it('prices missing rates only when the month is recalculated, then keeps the amount', async () => {
      await owner.ok(api.commission.setRates, {
        body: {
          card: { kind: 'agent', agentId: payAgentId },
          effectiveFrom: '2026-01-01',
          reason: 'Starting rates',
          rates: [{ productId, sourceId: null, amountCents: 7000 }],
        },
      });
      await world.runJobs();
      expect(await rows()).toMatchObject({ earnedCents: 0 });

      const before = await preview();
      expect(before.applied).toBe(false);
      expect(before.changes).toContainEqual(
        expect.objectContaining({
          order: expect.objectContaining({ id: orderId }),
          layer: 'agent',
          beforeCents: 0,
          afterCents: 7000,
        }),
      );
      const stale = await owner.fails(api.commission.recalculate, {
        params: { month },
        body: { confirm: 'f'.repeat(64) },
      });
      expect(stale.code).toBe('version_conflict');
      const applied = await owner.ok(api.commission.recalculate, {
        params: { month },
        body: { confirm: before.checksum },
      });
      expect(applied).toMatchObject({ applied: true, checksum: before.checksum });
      expect(
        await world.app.prisma.auditLog.count({
          where: { action: 'commission.month_recalculated' },
        }),
      ).toBe(1);
      expect((await preview()).changes).toEqual([]);

      const lines = await agentLines(orderId);
      expect(lines.items.filter((line) => line.kind === 'earn' && !line.reversed)).toMatchObject([
        { amountCents: 7000, rateCents: 7000, rateMissing: false },
      ]);
      expect(lines.items.filter((line) => line.kind === 'void')).toMatchObject([
        { amountCents: 0 },
      ]);

      await owner.ok(api.commission.setRates, {
        body: {
          card: { kind: 'agent', agentId: payAgentId },
          effectiveFrom: today,
          reason: 'New card',
          rates: [{ productId, sourceId: null, amountCents: 9000 }],
        },
      });
      await world.runJobs();
      const card = await owner.ok(api.commission.rateCard, {
        query: { card: `agent:${payAgentId}` },
      });
      expect(card.items.map((item) => item.amountCents)).toEqual([9000, 7000]);
      expect(await rows()).toMatchObject({
        earnedOrders: 1,
        earnedCents: 7000,
        closingCents: 7000,
      });
    });

    it('records a payment once per key', async () => {
      const params = { id: payAgentId };
      const body = { amountCents: 3000, paidOn: today, method: 'e-transfer' };
      const options = { idempotencyKey: `pay-${provider}-1` };
      const first = await finance.ok(api.agentPay.recordPayment, { params, body }, options);
      const again = await finance.ok(api.agentPay.recordPayment, { params, body }, options);
      expect(again.id).toBe(first.id);
      expect(first).toMatchObject({ kind: 'payment', amountCents: -3000, method: 'e-transfer' });
      const reused = await finance.fails(
        api.agentPay.recordPayment,
        { params, body: { ...body, amountCents: 1 } },
        options,
      );
      expect(reused.code).toBe('idempotency_key_reused');
      const future = await finance.fails(api.agentPay.recordPayment, {
        params,
        body: { ...body, paidOn: addDays(today, 2) },
      });
      expect(future.code).toBe('validation_failed');
      expect(await rows()).toMatchObject({ paidCents: 3000, closingCents: 4000 });
    });

    it('voids the earning of an open month after a provider clawback', async () => {
      const params = { id: orderId };
      await owner.ok(api.orders.recordPayout, { params, body: { to: 'paid', amountCents: 12000 } });
      await owner.ok(api.orders.recordPayout, {
        params,
        body: { to: 'clawed_back', amountCents: -12000 },
      });
      await world.runJobs();
      await world.runJobs();
      expect(await rows()).toMatchObject({
        earnedOrders: 0,
        earnedCents: 0,
        clawbackCents: 0,
        paidCents: 3000,
        closingCents: -3000,
      });
    });

    it('corrects a balance with an adjustment that has a reason', async () => {
      const params = { id: payAgentId };
      const noReason = await finance.fails(api.agentPay.addAdjustment, {
        params,
        body: { amountCents: 3000 } as never,
      });
      expect(noReason.code).toBe('validation_failed');
      const otherOrder = await createOrder();
      const wrongOrder = await finance.fails(api.agentPay.addAdjustment, {
        params,
        body: { amountCents: 3000, reason: 'x', orderId: otherOrder.id },
      });
      expect(wrongOrder.code).toBe('invalid_reference');
      await finance.ok(api.agentPay.addAdjustment, {
        params,
        body: { amountCents: 3000, reason: 'Overpaid after the clawback; agent repaid' },
      });
      expect(await rows()).toMatchObject({ adjustmentCents: 3000, closingCents: 0 });
      const previous = addDays(`${month}-01`, -1).slice(0, 7);
      const statement = await auditor.ok(api.agentPay.statement, {
        params,
        query: { from: previous, to: month },
      });
      expect(statement.months).toMatchObject([
        { month: previous, openingCents: 0, closingCents: 0 },
        { month, openingCents: 0, earnedCents: 0, paidCents: 3000, closingCents: 0 },
      ]);
    });

    it('exports the month as CSV and audits it', async () => {
      const reply = await owner.raw(toHttpRequest(api.agentPay.export, { query: { month } }));
      expect(reply.status).toBe(200);
      expect(String(reply.body)).toContain('PAYTEST,Pay Test');
      expect(
        await world.app.prisma.auditLog.count({ where: { action: 'agent_pay.exported' } }),
      ).toBe(1);
    });

    it('lets only the owner set rates and hides amounts from data entry', async () => {
      const admin = await world.as('admin');
      const body = {
        card: { kind: 'agent' as const, agentId: payAgentId },
        effectiveFrom: today,
        reason: 'x',
        rates: [{ productId, sourceId: null, amountCents: 1 }],
      };
      expect((await admin.fails(api.commission.setRates, { body })).code).toBe('forbidden');
      expect((await finance.fails(api.commission.setRates, { body })).code).toBe('forbidden');
      expect((await dataEntry.fails(api.agentPay.summary, { query: { month } })).code).toBe(
        'forbidden',
      );
      expect(
        (
          await auditor.fails(api.agentPay.recordPayment, {
            params: { id: payAgentId },
            body: { amountCents: 1, paidOn: today },
          })
        ).code,
      ).toBe('forbidden');
      await admin.ok(api.agentPay.recordPayment, {
        params: { id: payAgentId },
        body: { amountCents: 1, paidOn: today },
      });
    });

    it('refuses to change the ledger or the commission lines', async () => {
      await expect(
        world.app.prisma.agentLedgerEntry.updateMany({ data: { reason: 'x' } }),
      ).rejects.toThrow(/agent_ledger/);
      await expect(
        world.app.prisma.commissionLine.updateMany({ data: { reason: 'x' } }),
      ).rejects.toThrow(/commission_lines/);
      await expect(world.app.prisma.commissionLine.deleteMany({})).rejects.toThrow(
        /commission_lines/,
      );
    });
  });

  describe('commission engine', () => {
    const month = today.slice(0, 7);
    let engineAgentId: string;
    const linesOf = (id: string, layer: 'dealer' | 'agent') =>
      owner.ok(api.commission.lines, { query: { layer, orderId: id, limit: 50 } });

    beforeAll(async () => {
      const agent = await owner.ok(api.reference.createAgent, {
        body: { code: 'ENGINE', displayName: 'Engine Test' },
      });
      engineAgentId = agent.id;
      await owner.ok(api.commission.setRates, {
        body: {
          card: { kind: 'dealer_tier', tier: 1 },
          effectiveFrom: '2026-01-01',
          reason: 'Tier 1 card',
          rates: [{ productId, sourceId: null, amountCents: 20000 }],
        },
      });
      await owner.ok(api.commission.setRates, {
        body: {
          card: { kind: 'agent', agentId: engineAgentId },
          effectiveFrom: '2026-01-01',
          reason: 'Agent card',
          rates: [
            { productId, sourceId: null, amountCents: 5000 },
            { productId, sourceId, amountCents: 6000 },
          ],
        },
      });
    });

    it('writes a dealer and an agent line on install, at the source rate, keeping updatedAt', async () => {
      const { id } = await install({ agentId: engineAgentId });
      const before = await world.app.prisma.order.findUniqueOrThrow({ where: { id } });
      await world.runJobs();
      expect((await linesOf(id, 'dealer')).items).toMatchObject([
        { kind: 'earn', tier: 1, rateCents: 20000, amountCents: 20000, rateMissing: false },
      ]);
      expect((await linesOf(id, 'agent')).items).toMatchObject([
        { kind: 'earn', rateCents: 6000, basisPoints: 10000, amountCents: 6000 },
      ]);
      const after = await world.app.prisma.order.findUniqueOrThrow({ where: { id } });
      expect(after.updatedAt).toEqual(before.updatedAt);
      await world.runJobs();
      expect((await linesOf(id, 'agent')).items).toHaveLength(1);
    });

    it('voids both layers when an order of an open month is cancelled', async () => {
      const { id } = await createOrder({ agentId: engineAgentId });
      await move(id, 'scheduled', { installDate: today });
      await move(id, 'installed');
      await world.runJobs();
      await owner.ok(api.orders.transition, {
        params: { id },
        body: { to: 'cancelled', reason: 'Customer cancelled', force: true },
      });
      const cancelled = await world.app.prisma.order.findUniqueOrThrow({ where: { id } });
      expect(cancelled.commissionStatus).toBe('void');
      await world.runJobs();
      for (const layer of ['dealer', 'agent'] as const) {
        const { items } = await linesOf(id, layer);
        expect(items.map((line) => line.kind).sort()).toEqual(['earn', 'void']);
        expect(items.reduce((sum, line) => sum + line.amountCents, 0)).toBe(0);
      }
    });

    it('reprices the agent lines of the month when a multiplier is set', async () => {
      const { id } = await install({ agentId: engineAgentId });
      await world.runJobs();
      const created = await owner.ok(api.commission.createMultiplier, {
        body: { agentId: engineAgentId, month, sourceId: null, basisPoints: 15000 },
      });
      const again = await owner.fails(api.commission.createMultiplier, {
        body: { agentId: engineAgentId, month, sourceId: null, basisPoints: 12000 },
      });
      expect(again.code).toBe('already_exists');
      await world.runJobs();
      const active = (await linesOf(id, 'agent')).items.filter(
        (line) => line.kind === 'earn' && !line.reversed,
      );
      expect(active).toMatchObject([{ rateCents: 6000, basisPoints: 15000, amountCents: 9000 }]);

      const stale = await owner.fails(
        api.commission.updateMultiplier,
        { params: { id: created.id }, body: { removed: true } },
        { version: created.version + 1 },
      );
      expect(stale.code).toBe('version_conflict');
      const refused = await finance.fails(
        api.commission.updateMultiplier,
        { params: { id: created.id }, body: { basisPoints: 1 } },
        { version: created.version },
      );
      expect(refused.code).toBe('forbidden');
      await owner.ok(
        api.commission.updateMultiplier,
        { params: { id: created.id }, body: { removed: true } },
        { version: created.version },
      );
      await world.runJobs();
      const back = (await linesOf(id, 'agent')).items.filter(
        (line) => line.kind === 'earn' && !line.reversed,
      );
      expect(back).toMatchObject([{ basisPoints: 10000, amountCents: 6000 }]);
    });

    it('follows an agent who stops or starts earning a payout, for written lines too', async () => {
      const activeAgentLines = async (id: string) =>
        (await linesOf(id, 'agent')).items.filter((line) => line.kind === 'earn' && !line.reversed);
      const { id: earlier } = await install({ agentId: engineAgentId });
      await world.runJobs();
      expect(await activeAgentLines(earlier)).toHaveLength(1);

      const settings = await owner.ok(api.commission.settings);
      const agent = settings.agents.find((item) => item.id === engineAgentId);
      await owner.ok(
        api.commission.setAgentPayout,
        { params: { id: engineAgentId }, body: { earnsPayout: false } },
        { version: agent?.version ?? 0 },
      );
      const { id } = await install({ agentId: engineAgentId });
      await world.runJobs();
      expect((await linesOf(id, 'agent')).items).toEqual([]);
      expect((await linesOf(id, 'dealer')).items).toHaveLength(1);
      expect(await activeAgentLines(earlier)).toEqual([]);

      await owner.ok(
        api.commission.setAgentPayout,
        { params: { id: engineAgentId }, body: { earnsPayout: true } },
        { version: (agent?.version ?? 0) + 1 },
      );
      await world.runJobs();
      expect(await activeAgentLines(earlier)).toHaveLength(1);
      expect(await activeAgentLines(id)).toHaveLength(1);
    });

    it('never pays twice for an order paid on the old ledger, and takes it back once', async () => {
      const { id } = await install({ agentId: engineAgentId });
      await world.runJobs();
      const someUser = await world.app.prisma.user.findFirstOrThrow({ select: { id: true } });
      const policy = await world.app.prisma.policyVersion.findFirstOrThrow({
        orderBy: { version: 'desc' },
      });
      await world.app.prisma.agentLedgerEntry.create({
        data: {
          agentId: engineAgentId,
          kind: 'earned',
          amountCents: 4000n,
          orderId: id,
          period: new Date(`${month}-01T00:00:00Z`),
          occurredOn: new Date(`${today}T00:00:00Z`),
          policyVersion: policy.version,
          idempotencyKey: `agent-pay:earned:${id}`,
          createdById: someUser.id,
        },
      });
      // Any change to the order brings it back to the engine.
      await owner.ok(api.orders.transition, {
        params: { id },
        body: { to: 'disconnected', reason: 'Line moved' },
      });
      await world.runJobs();
      const active = (await linesOf(id, 'agent')).items.filter(
        (line) => line.kind === 'earn' && !line.reversed,
      );
      expect(active).toEqual([]);

      await owner.ok(api.orders.recordPayout, {
        params: { id },
        body: { to: 'paid', amountCents: 1 },
      });
      await owner.ok(api.orders.recordPayout, {
        params: { id },
        body: { to: 'clawed_back', amountCents: -1 },
      });
      await world.runJobs();
      await world.runJobs();
      const ledger = await world.app.prisma.agentLedgerEntry.findMany({
        where: { orderId: id },
        orderBy: { createdAt: 'asc' },
      });
      expect(ledger.map((row) => [row.kind, row.amountCents])).toEqual([
        ['earned', 4000n],
        ['clawback', -4000n],
      ]);
    });

    it('keeps paying a disconnected order', async () => {
      const { id } = await install({ agentId: engineAgentId });
      await world.runJobs();
      await owner.ok(api.orders.transition, {
        params: { id },
        body: { to: 'disconnected', reason: 'Customer moved' },
      });
      await world.runJobs();
      for (const layer of ['dealer', 'agent'] as const) {
        expect((await linesOf(id, layer)).items.map((line) => line.kind)).toEqual(['earn']);
      }
    });

    it('writes no lines for installs before the start date', async () => {
      const old = addDays(today, -400);
      const { id } = await createOrder({ agentId: engineAgentId, saleDate: old });
      await move(id, 'scheduled', { installDate: addDays(old, 2) });
      await move(id, 'installed');
      await world.runJobs();
      expect((await linesOf(id, 'dealer')).items).toEqual([]);
    });

    it('pays a mobile line the amounts typed on it, and reprices it when they change', async () => {
      const suffix = provider === 'mysql' ? 'M' : 'P';
      const mobile = await owner.ok(api.reference.createProduct, {
        body: { code: `MOBILE_TEST_${suffix}`, name: `Mobile test ${suffix}`, category: 'mobile' },
      });
      await owner.ok(
        api.commission.setProductMode,
        {
          params: { id: mobile.id },
          body: { mode: 'manual', refProductId: null, flatAmountCents: null },
        },
        { version: mobile.version },
      );
      const settings = await owner.ok(api.commission.settings);
      const gig = settings.products.find((item) => item.id === productId);
      const copying = await owner.fails(
        api.commission.setProductMode,
        {
          params: { id: productId },
          body: { mode: 'same_as_product', refProductId: mobile.id, flatAmountCents: null },
        },
        { version: gig?.version ?? 0 },
      );
      expect(copying.code).toBe('validation_failed');

      const { id } = await install({
        agentId: engineAgentId,
        lines: [{ productId: mobile.id, detail: 'Unlimited 50 GB' }],
      });
      const order = await owner.ok(api.orders.get, { params: { id } });
      expect(order.orderType).toBe('mobile');
      expect(order.lines).toMatchObject([{ detail: 'Unlimited 50 GB', quantity: 1 }]);
      await world.runJobs();
      expect((await linesOf(id, 'agent')).items).toMatchObject([
        { kind: 'earn', amountCents: 0, rateMissing: true },
      ]);

      const listed = await owner.ok(api.commission.manualLines, { params: { id } });
      const [line] = listed.items;
      expect(line).toMatchObject({ detail: 'Unlimited 50 GB', agentAmountCents: null });
      const lineId = line?.lineId ?? '';
      const amounts = { agentAmountCents: 4000, dealerAmountCents: 9000 };
      const stale = await owner.fails(
        api.commission.setManualLine,
        { params: { id, lineId }, body: amounts },
        { version: listed.orderVersion - 1 },
      );
      expect(stale.code).toBe('version_conflict');
      const admin = await world.as('admin');
      expect(
        (
          await admin.fails(
            api.commission.setManualLine,
            { params: { id, lineId }, body: amounts },
            { version: listed.orderVersion },
          )
        ).code,
      ).toBe('forbidden');
      const saved = await owner.ok(
        api.commission.setManualLine,
        { params: { id, lineId }, body: amounts },
        { version: listed.orderVersion },
      );
      expect(saved.item).toMatchObject(amounts);
      await world.runJobs();
      // Newest first: the typed amount replaces the $0 line, which is voided.
      expect((await linesOf(id, 'dealer')).items).toMatchObject([
        { kind: 'earn', amountCents: 9000, rateMissing: false },
        { kind: 'void', amountCents: 0 },
        { kind: 'earn', amountCents: 0, rateMissing: true },
      ]);
      const agentLines = (await linesOf(id, 'agent')).items;
      expect(agentLines[0]).toMatchObject({
        kind: 'earn',
        amountCents: 4000,
        rateMissing: false,
      });

      // The same amounts again change nothing; a product without typed amounts is refused.
      const again = await owner.ok(
        api.commission.setManualLine,
        { params: { id, lineId }, body: amounts },
        { version: saved.orderVersion },
      );
      await world.runJobs();
      expect((await linesOf(id, 'agent')).items).toHaveLength(agentLines.length);
      const plain = await install({ agentId: engineAgentId });
      const plainLines = await owner.ok(api.commission.manualLines, { params: { id: plain.id } });
      expect(plainLines.items).toEqual([]);
      const plainOrder = await owner.ok(api.orders.get, { params: { id: plain.id } });
      const refused = await owner.fails(
        api.commission.setManualLine,
        { params: { id: plain.id, lineId: plainOrder.lines[0]?.id ?? '' }, body: amounts },
        { version: plainLines.orderVersion },
      );
      expect(refused.code).toBe('not_manual_line');
      // A line is found only on its own order, and an unknown order is not found.
      const elsewhere = await owner.fails(
        api.commission.setManualLine,
        { params: { id: plain.id, lineId }, body: amounts },
        { version: plainLines.orderVersion },
      );
      expect(elsewhere.code).toBe('not_found');
      const unknown = await owner.fails(api.commission.manualLines, {
        params: { id: missingId },
      });
      expect(unknown.code).toBe('not_found');
      const audited = await world.app.prisma.auditLog.count({
        where: { action: 'order_line.amounts_set', entityId: lineId },
      });
      expect(audited).toBe(2);
      expect(again.orderVersion).toBe(saved.orderVersion + 1);
    });

    it('refuses a product that takes its rate from itself', async () => {
      const settings = await owner.ok(api.commission.settings);
      const product = settings.products.find((item) => item.id === productId);
      const refused = await owner.fails(
        api.commission.setProductMode,
        {
          params: { id: productId },
          body: { mode: 'same_as_product', refProductId: productId, flatAmountCents: null },
        },
        { version: product?.version ?? 0 },
      );
      expect(refused.code).toBe('validation_failed');
    });

    it('closes a month, lands later changes in the next open month, and pays agents', async () => {
      const next = addDays(`${month}-28`, 7).slice(0, 7);
      const { id: kept } = await install({ agentId: engineAgentId });
      await world.runJobs();
      const owed = (await owner.ok(api.commission.payouts, { params: { month } })).items.find(
        (item) => item.agent.id === engineAgentId,
      );
      expect(owed?.owedCents).toBeGreaterThan(0);
      const payBody = {
        agentId: engineAgentId,
        month,
        paidCents: 1000,
        paidOn: today,
        method: 'e-transfer',
      };
      const early = await owner.fails(
        api.commission.markPaid,
        { body: payBody },
        { idempotencyKey: `early-${provider}` },
      );
      expect(early.code).toBe('commission_month_open');

      const engine = world.app.nest.get(CommissionEngine);
      // A pass that read the months before the close, still running after it.
      const stale = await engine.loadContext(world.app.prisma);
      const closed = await owner.ok(api.commission.closeMonth, { params: { month }, body: {} });
      expect(closed).toMatchObject({ status: 'closed', finalTier: 1 });
      expect(
        (await owner.fails(api.commission.closeMonth, { params: { month }, body: {} })).code,
      ).toBe('commission_month_closed');
      expect(
        (await owner.fails(api.commission.recalculate, { params: { month }, body: {} })).code,
      ).toBe('commission_month_closed');
      expect(await finance.ok(api.commission.month, { params: { month } })).toMatchObject({
        tierIsFinal: true,
        nextTierAt: null,
      });

      const { id: late } = await install({ agentId: engineAgentId });
      await expect(
        world.app.prisma.$transaction((tx) => engine.syncOrder(tx, late, stale)),
      ).rejects.toBeInstanceOf(StaleContext);
      expect(await world.app.prisma.commissionLine.count({ where: { orderId: late } })).toBe(0);
      // The database refuses a line in a closed month, whatever writes it.
      const written = await world.app.prisma.commissionLine.findFirstOrThrow({
        where: { orderId: kept, layer: 'dealer' },
      });
      await expect(
        world.app.prisma.commissionLine.create({
          data: {
            layer: written.layer,
            kind: 'earn',
            orderId: written.orderId,
            orderLineId: written.orderLineId,
            agentId: written.agentId,
            sourceId: written.sourceId,
            productId: written.productId,
            rateProductId: written.rateProductId,
            quantity: written.quantity,
            month: written.month,
            tier: written.tier,
            rateCents: written.rateCents,
            basisPoints: written.basisPoints,
            rateMissing: written.rateMissing,
            amountCents: written.amountCents,
            policyVersion: written.policyVersion,
            createdById: written.createdById,
          },
        }),
      ).rejects.toThrow(/commission month.*closed/);
      await owner.ok(api.orders.transition, {
        params: { id: kept },
        body: { to: 'cancelled', reason: 'Customer cancelled', force: true },
      });
      await world.runJobs();
      expect((await linesOf(late, 'dealer')).items).toMatchObject([
        { kind: 'earn', month: next, earnedMonth: month },
      ]);
      const reversals = (await linesOf(kept, 'dealer')).items.filter(
        (line) => line.kind !== 'earn',
      );
      expect(reversals).toMatchObject([{ kind: 'clawback', month: next }]);

      const future = await owner.fails(
        api.commission.markPaid,
        { body: { ...payBody, paidOn: addDays(today, 3) } },
        { idempotencyKey: `future-${provider}` },
      );
      expect(future.code).toBe('validation_failed');
      const invalidAmount = await owner.fails(
        api.commission.markPaid,
        { body: { ...payBody, paidCents: -1 } },
        { idempotencyKey: `negative-${provider}` },
      );
      expect(invalidAmount.code).toBe('validation_failed');
      const refused = await dataEntry.fails(
        api.commission.markPaid,
        { body: payBody },
        { idempotencyKey: `data-entry-${provider}` },
      );
      expect(refused.code).toBe('forbidden');
      const paid = await owner.ok(
        api.commission.markPaid,
        { body: payBody },
        { idempotencyKey: `pay-${provider}` },
      );
      const again = await owner.ok(
        api.commission.markPaid,
        { body: payBody },
        { idempotencyKey: `pay-${provider}` },
      );
      expect(again.id).toBe(paid.id);
      expect(paid).toMatchObject({ paidCents: 1000, owedCents: owed?.owedCents });
      const second = await owner.fails(
        api.commission.markPaid,
        { body: payBody },
        { idempotencyKey: `pay2-${provider}` },
      );
      expect(second.code).toBe('already_exists');
      const row = (await owner.ok(api.commission.payouts, { params: { month } })).items.find(
        (item) => item.agent.id === engineAgentId,
      );
      expect(row?.varianceCents).toBe((owed?.owedCents ?? 0) - 1000);
      const statement = await owner.ok(api.agentPay.statement, {
        params: { id: engineAgentId },
        query: { from: month, to: month },
      });
      expect(statement.months[0]).toMatchObject({ paidCents: 1000, payout: { paidOn: today } });
      expect(
        (await finance.fails(api.commission.closeMonth, { params: { month }, body: {} })).code,
      ).toBe('forbidden');

      const ownAgent = await world.as('agent', { agentId: engineAgentId });
      const own = await ownAgent.ok(api.commission.payouts, { params: { month } });
      expect(own.items.map((item) => item.agent.id)).toEqual([engineAgentId]);
      // Who gets the payout email is worked out when it is sent: the login made since gets it.
      const ownEmail = (await ownAgent.ok(api.auth.me)).user.email;
      await world.runJobs();
      expect(
        world.mail.filter((email) => email.to.includes(ownEmail)).map((email) => email.subject),
      ).toContainEqual(expect.stringMatching(/^Your payout for .+ was paid$/));
      expect(
        world.mail.find((email) => email.to.includes(ownEmail) && /payout/.test(email.subject))
          ?.text,
      ).toContain('$10.00');

      const reopen = { params: { month }, body: { reason: 'Correction' } };
      expect((await owner.fails(api.commission.reopenMonth, reopen)).code).toBe(
        'commission_month_paid',
      );
      const unmark = { params: { id: paid.id }, body: { reason: 'Paid the wrong amount' } };
      expect(
        (await owner.fails(api.commission.unmarkPaid, unmark, { version: paid.version + 1 })).code,
      ).toBe('version_conflict');
      await owner.ok(api.commission.unmarkPaid, unmark, { version: paid.version });
      expect(await owner.ok(api.commission.reopenMonth, reopen)).toMatchObject({ status: 'open' });
      expect(
        await world.app.prisma.auditLog.count({
          where: { action: { in: ['commission.month_closed', 'commission.month_reopened'] } },
        }),
      ).toBe(2);
      await expect(world.app.prisma.agentPayout.deleteMany({})).rejects.toThrow(/agent_payouts/);
    });

    it('reports the dealer P&L and exports the agent report', async () => {
      const report = await finance.ok(api.commission.dealerReport, {
        query: { from: month, to: month },
      });
      const summary = await finance.ok(api.commission.month, { params: { month } });
      expect(report.items).toMatchObject([
        { month, dealerCents: summary.dealerCents, agentCents: summary.agentCents, paidCents: 0 },
      ]);
      const reply = await owner.raw(
        toHttpRequest(api.commission.agentReport, { query: { month } }),
      );
      expect(reply.status).toBe(200);
      expect(String(reply.body)).toContain('Engine Test');
    });

    it('sums the month and hides dealer figures from users without access', async () => {
      const summary = await finance.ok(api.commission.month, { params: { month } });
      // The default tiers start at 0, 200 and 250 installs.
      expect(summary).toMatchObject({
        month,
        status: 'open',
        tier: 1,
        tierIsFinal: false,
        nextTierAt: 200,
      });
      expect(summary.keptCents).toBe(summary.dealerCents - summary.agentCents);
      const row = summary.agents.find((item) => item.agent.id === engineAgentId);
      expect(row?.dealerCents).toBeGreaterThan(0);
      expect((await dataEntry.fails(api.commission.month, { params: { month } })).code).toBe(
        'forbidden',
      );
      expect(
        (
          await dataEntry.fails(api.commission.lines, {
            query: { layer: 'agent', limit: 10 },
          })
        ).code,
      ).toBe('forbidden');
    });
  });

  describe('imports', () => {
    const HEADER =
      'Name,Status,Products,Pay Status,Account Number,Order Number,Phone,Install date,Sale date,Email,Address,Agent,Source,Notes';
    let files = 0;
    const row = (change: Record<string, string> = {}) => {
      const cells = {
        name: 'Sam Sample',
        status: 'Installed',
        products: '"1.5Gig, Plus"',
        payout: 'PAID',
        account: nextAccount(),
        order: '0012345678901',
        phone: '604-555-0150',
        install: '"September 8, 2026"',
        sale: '"September 4, 2026"',
        email: 'sam@example.com',
        address: '"5 Test Rd, Calgary, AB T3T 3T3"',
        agent: 'SADMAN',
        source: 'Facebook',
        notes: '',
        ...change,
      };
      return Object.values(cells).join(',');
    };
    const upload = async (...rows: string[]) => {
      files += 1;
      const reply = await owner.upload([HEADER, ...rows].join('\n'), `${files}.csv`);
      expect(reply.status, JSON.stringify(reply.body)).toBe(202);
      await world.runJobs();
      return owner.ok(api.imports.get, { params: { id: reply.body.id } });
    };
    const commit = async (id: string, acceptUnconfirmed = false) => {
      await owner.ok(api.imports.commit, { params: { id }, body: { acceptUnconfirmed } });
      await world.runJobs();
      return owner.ok(api.imports.get, { params: { id } });
    };
    const rowsOf = async (id: string) =>
      (await owner.ok(api.imports.rows, { params: { id }, query: { limit: 200 } })).items;
    const orderOf = async (id: string, index = 0) =>
      owner.ok(api.orders.get, { params: { id: (await rowsOf(id))[index]?.orderId ?? '' } });

    it('checks, saves and repeats without changing anything', async () => {
      const account = nextAccount();
      const rows = [
        row({ account, order: '' }),
        row({ name: 'Pat Pending', payout: 'PENDING', order: '', phone: '', email: '' }),
        row({ name: 'Bad Date', sale: 'someday', order: '' }),
      ];
      const preview = await upload(...rows);
      expect(preview).toMatchObject({
        status: 'previewed',
        rowCount: 3,
        counts: { create: 2, warnings: 1, errors: 1 },
      });
      const done = await commit(preview.id);
      expect(done).toMatchObject({ status: 'committed', committedRows: 3 });
      const order = await orderOf(preview.id);
      expect(order).toMatchObject({
        accountNumber: account,
        serviceStatus: 'installed',
        commissionStatus: 'paid',
        saleDate: '2026-09-04',
        installDate: '2026-09-08',
      });
      expect(order.products).toHaveLength(2);

      const again = await owner.upload([HEADER, ...rows].join('\n'));
      expect(again.status).toBe(409);
      const copy = await upload(...rows, '');
      // The second row is now late, so the CRM is ahead of the file and stays as it is.
      expect(copy.counts).toMatchObject({ create: 0, update: 0, unchanged: 2 });
    });

    it('updates a known order, fills blanks, and can be undone', async () => {
      const account = nextAccount();
      const recent = {
        name: 'Uma Update',
        email: 'uma@example.com',
        sale: addDays(today, -9),
        install: addDays(today, -5),
      };
      const first = await commit(
        (await upload(row({ ...recent, account, order: '', payout: 'PENDING', phone: '' }))).id,
      );
      const before = await orderOf(first.id);
      expect(before.commissionStatus).toBe('expected');
      const second = await upload(row({ ...recent, account, order: '0099999999999' }));
      expect(second.counts.update).toBe(1);
      await commit(second.id);
      const after = await orderOf(second.id);
      expect(after).toMatchObject({
        id: before.id,
        commissionStatus: 'paid',
        orderNumber: '0099999999999',
      });
      expect(after.contact.phone).not.toBeNull();

      const undone = await owner.ok(api.imports.rollback, { params: { id: second.id } });
      expect(undone.status).toBe('rolled_back');
      expect(await owner.ok(api.orders.get, { params: { id: before.id } })).toMatchObject({
        commissionStatus: 'expected',
        orderNumber: null,
        contact: { phone: null },
      });
      await owner.ok(api.imports.rollback, { params: { id: first.id } });
      await owner.fails(api.orders.get, { params: { id: before.id } });
      const repeated = await upload(row({ account, order: '0099999999999' }));
      expect(repeated.counts.create).toBe(1);
    });

    it('restores the exact status when an import is undone', async () => {
      const account = nextAccount();
      const recent = { name: 'Rhea Restore', sale: addDays(today, -9), order: '' };
      const first = await commit(
        (await upload(row({ ...recent, account, status: 'Scheduled', install: '', payout: '' })))
          .id,
      );
      const imported = await orderOf(first.id);
      const custom = await owner.ok(api.orderStatuses.create, {
        body: {
          code: `waiting_${provider}`,
          name: 'Waiting on customer',
          stage: imported.serviceStatus,
        },
      });
      // Set directly, as a user change would block the rollback.
      await world.app.prisma.order.update({
        where: { id: imported.id },
        data: { statusId: custom.id },
      });
      const second = await upload(
        row({ ...recent, account, install: addDays(today, -2), payout: 'PENDING' }),
      );
      await commit(second.id);
      expect((await orderOf(second.id)).serviceStatus).toBe('installed');
      await owner.ok(api.imports.rollback, { params: { id: second.id } });
      expect(await owner.ok(api.orders.get, { params: { id: imported.id } })).toMatchObject({
        serviceStatus: imported.serviceStatus,
        status: { id: custom.id },
      });
    });

    it('keeps two rows on one account as two orders and flags them', async () => {
      const account = nextAccount();
      const item = await commit(
        (
          await upload(
            row({ name: 'One Shared', account, order: '' }),
            row({ name: 'Two Shared', account, order: '' }),
          )
        ).id,
      );
      const [first, second] = [await orderOf(item.id, 0), await orderOf(item.id, 1)];
      expect(first.id).not.toBe(second.id);
      const { items } = await owner.ok(api.exceptions.list, { query: { orderId: second.id } });
      expect(items.map((e) => e.ruleCode)).toContain('R7');
    });

    it('opens one exception when the commission does not fit the service status', async () => {
      const item = await commit(
        (await upload(row({ name: 'Cleo Clawback', order: '', payout: 'CLAWBACK' }))).id,
      );
      const { id } = await orderOf(item.id);
      const { items } = await owner.ok(api.exceptions.list, { query: { orderId: id } });
      expect(items.map((e) => e.ruleCode)).toEqual(['R3']);
    });

    it('does not undo an import whose orders were changed later', async () => {
      const item = await commit((await upload(row({ order: '' }))).id);
      const { id } = await orderOf(item.id);
      await owner.ok(api.orders.addNote, { params: { id }, body: { body: 'Called' } });
      const problem = await owner.fails(api.imports.rollback, { params: { id: item.id } });
      expect(problem.code).toBe('import_changed_since');
    });

    it('needs an owner to accept meanings that are not confirmed', async () => {
      const item = await upload(row({ order: '', payout: '"MISSING, PAY2"' }));
      expect(item.usesUnconfirmedPolicy).toBe(true);
      const params = { id: item.id };
      expect((await owner.fails(api.imports.commit, { params, body: {} })).code).toBe(
        'import_unconfirmed',
      );
      const admin = await world.as('admin');
      await admin.fails(api.imports.commit, { params, body: { acceptUnconfirmed: true } });
      expect((await commit(item.id, true)).status).toBe('committed');
      expect((await orderOf(item.id)).commissionStatus).toBe('missing');
    });

    it('asks for a mapping when a column is not recognised', async () => {
      const header = HEADER.replace('Pay Status', 'Payment');
      const reply = await owner.upload([header, row({ order: '' })].join('\n'));
      expect(reply.body).toMatchObject({ status: 'parsed', missingColumns: ['payout'] });
      const params = { id: reply.body.id };
      await owner.fails(api.imports.setMapping, { params, body: { mapping: { Name: 'name' } } });
      await owner.ok(api.imports.setMapping, {
        params,
        body: { mapping: { ...reply.body.mapping, Payment: 'payout' } },
      });
      await world.runJobs();
      const checked = await owner.ok(api.imports.get, { params });
      expect(checked).toMatchObject({ status: 'previewed', counts: { create: 1 } });
    });

    it('continues after a failure in the middle without saving a row twice', async () => {
      const rows = Array.from({ length: 150 }, (_, index) =>
        row({ name: `Batch Person${index}`, order: '', phone: '', email: '' }),
      );
      const item = await upload(...rows);
      const { importRow } = world.app.prisma;
      const where = { importId_rowNumber: { importId: item.id, rowNumber: 120 } };
      const { raw } = await importRow.findUniqueOrThrow({ where });
      await importRow.update({ where, data: { raw: Prisma.JsonNull } });
      const stopped = await commit(item.id);
      expect(stopped).toMatchObject({ status: 'previewed', committedRows: 100 });
      expect(stopped.error).not.toBeNull();

      await importRow.update({ where, data: { raw: raw as Prisma.InputJsonObject } });
      const done = await commit(item.id);
      expect(done).toMatchObject({ status: 'committed', committedRows: 150, error: null });
      const ids = (await rowsOf(item.id)).map((r) => r.orderId);
      expect(new Set(ids).size).toBe(150);
      const { items } = await owner.ok(api.orders.list, {
        query: { search: 'batch person', limit: 200 },
      });
      expect(items).toHaveLength(150);
    });

    it('refuses files that are not CSV', async () => {
      const reply = await owner.upload(Buffer.from([0xff, 0xfe, 0x00]));
      expect(reply.status).toBe(422);
    });

    describe('monthly exports', () => {
      const NOTION_HEADER =
        'Name,Status,Products,Property,Account Number,Install Date,Agent,Source,Notes';
      const notionRow = (change: Record<string, string> = {}) =>
        Object.values({
          name: 'Nora Notion',
          status: 'Installed',
          products: '1.5Gig',
          payout: 'PAID',
          account: nextAccount(),
          install: '"September 8, 2026"',
          agent: 'SADMAN',
          source: 'Facebook',
          notes: '',
          ...change,
        }).join(',');
      const uploadMonth = async (month: string | null, ...rows: string[]) => {
        files += 1;
        const reply = await owner.sendFile(
          month ? `/imports?saleMonth=${month}` : '/imports',
          [NOTION_HEADER, ...rows].join('\n'),
          `notion-${files}.csv`,
          'text/csv',
        );
        expect(reply.status, JSON.stringify(reply.body)).toBe(202);
        await world.runJobs();
        return owner.ok(api.imports.get, {
          params: { id: (reply.body as { id: string }).id },
        });
      };
      const reportOf = (id: string) => owner.ok(api.imports.report, { params: { id } });

      it('uses the month of the file as the sale date and checks the counts', async () => {
        const item = await uploadMonth(
          '2026-09',
          notionRow(),
          notionRow({ name: 'Cal Cancelled', status: 'Cancelled', install: '', payout: 'MISSING' }),
        );
        expect(item).toMatchObject({ status: 'previewed', saleMonth: '2026-09' });
        expect(item.missingColumns).toEqual([]);
        expect((await rowsOf(item.id))[0]?.issues.map((issue) => issue.code)).toContain(
          'SALE_DATE_FROM_MONTH',
        );

        const before = await reportOf(item.id);
        expect(before).toMatchObject({ checked: true, committed: false, matches: null });
        expect(before.statuses).toEqual([
          { month: '2026-09', status: 'cancelled', source: 1, imported: null, matches: null },
          { month: '2026-09', status: 'installed', source: 1, imported: null, matches: null },
        ]);
        expect(before.payouts.map(({ status, source }) => [status, source])).toEqual([
          ['paid', 1],
          ['void', 1],
        ]);

        await commit(item.id);
        const saved = await orderOf(item.id);
        expect(saved.saleDate).toBe('2026-09-01');
        const after = await reportOf(item.id);
        expect(after).toMatchObject({ committed: true, matches: true });
        expect(after.statuses.every((count) => count.imported === count.source)).toBe(true);

        // Later changes to the orders do not change what the import saved.
        await world.app.prisma.order.update({
          where: { id: saved.id },
          data: { commissionStatus: 'missing', deletedAt: new Date() },
        });
        expect((await reportOf(item.id)).matches).toBe(true);
      });

      it('matches a blank or unknown pay status saved as not due', async () => {
        const item = await uploadMonth(
          '2026-09',
          notionRow({ payout: '' }),
          notionRow({ name: 'Una Unknown', payout: 'SOMEDAY' }),
        );
        const before = await reportOf(item.id);
        expect(before.payouts.map(({ status, source }) => [status, source])).toEqual([
          ['not_due', 2],
        ]);
        expect(before.unresolved).toEqual([
          { field: 'payout', value: 'SOMEDAY', rows: 1, placeholderCode: null },
        ]);
        await commit(item.id);
        expect((await reportOf(item.id)).matches).toBe(true);
      });

      it('asks for the month when the file has no sale date column', async () => {
        const item = await uploadMonth(null, notionRow());
        expect(item).toMatchObject({ status: 'parsed', saleMonth: null });
        expect(item.missingColumns).toEqual(['saleDate']);
        const report = await reportOf(item.id);
        expect(report).toMatchObject({ checked: false, statuses: [], matches: null });

        await owner.ok(api.imports.setMapping, {
          params: { id: item.id },
          body: { mapping: item.mapping, saleMonth: '2026-10' },
        });
        await world.runJobs();
        const mapped = await owner.ok(api.imports.get, { params: { id: item.id } });
        expect(mapped).toMatchObject({ status: 'previewed', saleMonth: '2026-10' });

        const removed = await owner.fails(api.imports.setMapping, {
          params: { id: item.id },
          body: { mapping: item.mapping, saleMonth: null },
        });
        expect(removed.code).toBe('validation_failed');
      });

      it('refuses a month that is not YYYY-MM', async () => {
        const reply = await owner.sendFile(
          '/imports?saleMonth=2026-13',
          [NOTION_HEADER, notionRow()].join('\n'),
          'bad-month.csv',
          'text/csv',
        );
        expect(reply.status).toBe(400);
      });

      it('reports unresolved values, duplicates and differences', async () => {
        const shared = nextAccount();
        const item = await uploadMonth(
          '2026-09',
          notionRow({ account: shared }),
          notionRow({ account: shared, name: 'Dee Duplicate' }),
          notionRow({ agent: 'Newbie H.', source: 'Billboard' }),
        );
        const report = await reportOf(item.id);
        expect(report).toMatchObject({ rowCount: 3, errors: 1, duplicateRows: 2 });
        expect(report.unresolved).toEqual([
          { field: 'agent', value: 'Newbie H.', rows: 1, placeholderCode: 'NEWBIE_H' },
          { field: 'source', value: 'Billboard', rows: 1, placeholderCode: null },
        ]);

        await commit(item.id);
        const after = await reportOf(item.id);
        expect(after.matches).toBe(false);
        expect(after.statuses).toEqual([
          { month: '2026-09', status: 'installed', source: 3, imported: 2, matches: false },
        ]);
      });

      it('adds inactive placeholder agents only on request, then checks again', async () => {
        const item = await uploadMonth(
          '2026-09',
          notionRow({ agent: 'Ghost Rep' }),
          notionRow({ agent: 'GHOSTLY' }),
        );
        expect(item.counts.errors).toBe(2);
        const names = { names: ['ghost rep'] };
        const denied = await dataEntry.fails(api.imports.createPlaceholderAgents, {
          params: { id: item.id },
          body: names,
        });
        expect(denied.status).toBe(403);
        const stranger = await owner.fails(api.imports.createPlaceholderAgents, {
          params: { id: item.id },
          body: { names: ['SADMAN'] },
        });
        expect(stranger.code).toBe('invalid_reference');

        await owner.ok(api.imports.createPlaceholderAgents, {
          params: { id: item.id },
          body: { names: ['ghost rep', 'GHOSTLY'] },
        });
        await world.runJobs();
        const checked = await owner.ok(api.imports.get, { params: { id: item.id } });
        expect(checked.counts).toMatchObject({ errors: 0, create: 2 });

        const agents = await world.app.prisma.agent.findMany({
          where: { code: { in: ['GHOST_REP', 'GHOSTLY'] } },
          include: { aliases: true },
          orderBy: { code: 'asc' },
        });
        expect(
          agents.map(({ code, active, displayName, earnsPayout }) => ({
            code,
            active,
            displayName,
            earnsPayout,
          })),
        ).toEqual([
          { code: 'GHOSTLY', active: false, displayName: 'GHOSTLY', earnsPayout: false },
          { code: 'GHOST_REP', active: false, displayName: 'Ghost Rep', earnsPayout: false },
        ]);
        expect(agents[1]?.aliases.map((alias) => alias.alias)).toEqual(['ghost rep']);
        expect(agents[0]?.aliases).toEqual([]);
        const logged = await world.app.prisma.auditLog.count({
          where: { action: 'agent.placeholder_created', entityId: { in: agents.map((a) => a.id) } },
        });
        expect(logged).toBe(2);

        const again = await owner.fails(api.imports.createPlaceholderAgents, {
          params: { id: item.id },
          body: names,
        });
        expect(again.code).toBe('invalid_reference');
      });

      it('refuses a placeholder whose code is taken', async () => {
        const other = await uploadMonth('2026-09', notionRow({ agent: 'Sadman!' }));
        const clash = await owner.fails(api.imports.createPlaceholderAgents, {
          params: { id: other.id },
          body: { names: ['Sadman!'] },
        });
        expect(clash.code).toBe('already_exists');
      });

      it('refuses names that would share a code, and an import being saved', async () => {
        const item = await uploadMonth(
          '2026-09',
          notionRow({ agent: 'Twin A' }),
          notionRow({ agent: 'TWIN-A' }),
        );
        const twins = await owner.fails(api.imports.createPlaceholderAgents, {
          params: { id: item.id },
          body: { names: ['Twin A', 'TWIN-A'] },
        });
        expect(twins.code).toBe('validation_failed');
        expect(await world.app.prisma.agent.count({ where: { code: 'TWIN_A' } })).toBe(0);

        await world.app.prisma.import.update({
          where: { id: item.id },
          data: { checkpointRow: 1 },
        });
        const started = await owner.fails(api.imports.createPlaceholderAgents, {
          params: { id: item.id },
          body: { names: ['Twin A'] },
        });
        expect(started.code).toBe('import_not_ready');
      });
    });
  });

  describe('agreements', () => {
    type Item = ResponseOf<typeof api.agreements.get>;
    const newBatch = (client = owner, body: object = {}) =>
      client.ok(api.agreements.createBatch, { body });
    const uploadPdf = async (
      batchId: string,
      pdf: Buffer,
      client = owner,
      name = 'Test Customer-6045550123.pdf',
    ) => {
      const reply = await client.sendFile(
        `/agreement-batches/${batchId}/files`,
        pdf,
        name,
        'application/pdf',
      );
      return reply as { status: number; body: Item & { code?: string; detail?: string } };
    };
    const read = (id: string, client = owner) => client.ok(api.agreements.get, { params: { id } });

    it('reads an uploaded agreement, creates the order and remembers the product', async () => {
      const account = nextAccount();
      const pdf = textPdf(agreementLines(account));
      const batch = await newBatch(owner, { agentId, sourceId });
      // Portals add blank lines before the PDF and a web page after it.
      const wrapped = Buffer.concat([
        Buffer.from('\n\n\n'),
        pdf,
        Buffer.from('<html>portal</html>'),
      ]);
      const uploaded = await uploadPdf(batch.id, wrapped);
      expect(uploaded.status).toBe(202);
      expect(uploaded.body).toMatchObject({
        status: 'processing',
        byteSize: pdf.length,
        sameFileAs: null,
      });

      await world.runJobs();
      const item = await read(uploaded.body.id);
      expect(item).toMatchObject({
        status: 'extracted',
        template: 'rogers_cis',
        customerName: 'Test Customer',
        identifier: account,
        saleDate: '2026-12-03',
        method: 'text',
        hint: { name: 'Test Customer', phone: '+16045550123' },
        batch: { agentId, sourceId },
      });
      const [line] = item.suggestions;
      expect(line).toMatchObject({ productId: null });

      const file = await owner.raw({ method: 'GET', url: `/files/${item.fileId}` });
      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toBe('application/pdf');
      expect(String(file.body).startsWith('%PDF-')).toBe(true);
      expect(String(file.body).includes('portal')).toBe(false);

      const order = { ...orderBody({ accountNumber: account, saleDate: '2026-12-03' }) };
      const stale = await owner.fails(
        api.agreements.confirm,
        { params: { id: item.id }, body: { order } },
        { version: item.version + 5 },
      );
      expect(stale.code).toBe('version_conflict');
      const confirmed = await owner.ok(
        api.agreements.confirm,
        {
          params: { id: item.id },
          body: { order, rememberProducts: [{ key: line?.key ?? '', productId }] },
        },
        { version: item.version, idempotencyKey: 'confirm-once-key' },
      );
      expect(confirmed).toMatchObject({ status: 'confirmed' });
      const replay = await owner.ok(
        api.agreements.confirm,
        { params: { id: item.id }, body: { order } },
        { version: item.version, idempotencyKey: 'confirm-once-key' },
      );
      expect(replay.orderId).toBe(confirmed.orderId);
      const created = await owner.ok(api.orders.get, { params: { id: confirmed.orderId ?? '' } });
      expect(created.accountNumber).toBe(account);
      expect(created.files).toEqual([{ id: item.fileId, uploadedAt: expect.any(String) }]);

      // The same bytes again: flagged as the same file and as a duplicate of the new order.
      const again = await uploadPdf(batch.id, pdf);
      expect(again.body.sameFileAs).toBe(item.id);
      await world.runJobs();
      const second = await read(again.body.id);
      expect(second).toMatchObject({ status: 'duplicate', duplicateOrderId: created.id });
      expect(second.suggestions[0]?.productId).toBe(productId);
      const twice = await owner.fails(
        api.agreements.confirm,
        { params: { id: item.id }, body: { order } },
        { version: confirmed.version },
      );
      expect(twice.code).toBe('agreement_not_ready');
      const audit = await world.app.prisma.auditLog.count({
        where: { action: 'file.downloaded', entityId: item.fileId },
      });
      expect(audit).toBe(1);
    });

    it('refuses files that are not safe PDFs and full batches', async () => {
      const batch = await newBatch();
      const notPdf = await uploadPdf(batch.id, Buffer.from('<html>login page</html>'));
      expect(notPdf.status).toBe(422);
      expect(notPdf.body.code).toBe('invalid_file');
      const locked = await uploadPdf(
        batch.id,
        Buffer.from('%PDF-1.7\n<< /Encrypt 5 0 R >>\n%%EOF\n'),
      );
      expect(locked.body.detail).toMatch(/password-protected/);
      for (let index = 0; index < 3; index += 1) {
        expect((await uploadPdf(batch.id, textPdf([`Page ${index}`]))).status).toBe(202);
      }
      const full = await uploadPdf(batch.id, textPdf(['One more']));
      expect(full.body.code).toBe('batch_full');
      const missing = await uploadPdf(missingId, textPdf(['x']));
      expect(missing.status).toBe(404);
    });

    it('asks for review when a scan has no text, and can skip and retry', async () => {
      const batch = await newBatch();
      const uploaded = await uploadPdf(batch.id, textPdf([]), owner, 'scan.pdf');
      await world.runJobs();
      const item = await read(uploaded.body.id);
      expect(item).toMatchObject({ status: 'needs_review', template: 'unknown' });
      expect(item.fields?.warnings[0]).toMatch(/no text layer.*not installed/);
      const skipped = await owner.ok(
        api.agreements.skip,
        { params: { id: item.id }, body: { reason: 'Not a sale' } },
        { version: item.version },
      );
      expect(skipped.status).toBe('skipped');
      const retried = await owner.ok(
        api.agreements.retry,
        { params: { id: item.id } },
        { version: skipped.version },
      );
      expect(retried.status).toBe('processing');
      const counts = await owner.ok(api.agreements.counts);
      expect(counts.processing).toBeGreaterThanOrEqual(1);
      const list = await owner.ok(api.agreements.list, {
        query: { status: 'processing', limit: 50 },
      });
      expect(list.items.some((row) => row.id === item.id)).toBe(true);
    });

    it('shows an agent only their own uploads and files', async () => {
      const agent = await world.as('agent', { agentId: otherAgentId });
      const ownBatch = await newBatch(agent, { agentId });
      expect(ownBatch.agentId).toBe(otherAgentId);
      const ownItem = await uploadPdf(ownBatch.id, textPdf(['Mine']), agent);
      expect(ownItem.status).toBe(202);

      const batch = await newBatch();
      const theirs = await uploadPdf(batch.id, textPdf(['Theirs']));
      expect((await agent.fails(api.agreements.get, { params: { id: theirs.body.id } })).code).toBe(
        'not_found',
      );
      expect((await uploadPdf(batch.id, textPdf(['x']), agent)).status).toBe(404);
      const file = await agent.raw({ method: 'GET', url: `/files/${theirs.body.fileId}` });
      expect(file.status).toBe(404);
      const own = await agent.raw({ method: 'GET', url: `/files/${ownItem.body.fileId}` });
      expect(own.status).toBe(200);
      const list = await agent.ok(api.agreements.list, { query: { limit: 200 } });
      expect(list.items.map((row) => row.id)).toEqual([ownItem.body.id]);
    });

    it('reads an agreement again once its order was deleted', async () => {
      const account = nextAccount();
      const batch = await newBatch(owner, { agentId, sourceId });
      const uploaded = await uploadPdf(batch.id, textPdf(agreementLines(account)));
      await world.runJobs();
      const item = await read(uploaded.body.id);
      const order = orderBody({ accountNumber: account, saleDate: '2026-12-03', status: 'draft' });
      const confirmed = await owner.ok(
        api.agreements.confirm,
        { params: { id: item.id }, body: { order } },
        { version: item.version },
      );
      expect(confirmed.orderDeleted).toBe(false);
      const created = await owner.ok(api.orders.get, { params: { id: confirmed.orderId ?? '' } });
      const refused = await owner.fails(
        api.agreements.retry,
        { params: { id: item.id } },
        { version: confirmed.version },
      );
      expect(refused.code).toBe('agreement_not_ready');
      await owner.ok(
        api.orders.remove,
        { params: { id: created.id }, body: { reason: 'Wrong customer' } },
        { version: created.version },
      );
      const orphaned = await read(item.id);
      expect(orphaned).toMatchObject({ status: 'confirmed', orderDeleted: true });
      const retried = await owner.ok(
        api.agreements.retry,
        { params: { id: item.id } },
        { version: orphaned.version },
      );
      expect(retried).toMatchObject({ status: 'processing', orderId: null, orderDeleted: false });
    });

    it('shows the raw text, compares it with the order and reads it again on request', async () => {
      const account = nextAccount();
      const batch = await newBatch(owner, { agentId, sourceId });
      const uploaded = await uploadPdf(batch.id, textPdf(agreementLines(account)));
      await world.runJobs();
      const item = await read(uploaded.body.id);
      const confirmed = await owner.ok(
        api.agreements.confirm,
        {
          params: { id: item.id },
          body: { order: orderBody({ accountNumber: account, saleDate: '2026-12-03' }) },
        },
        { version: item.version },
      );
      const orderId = confirmed.orderId ?? '';
      const list = () => owner.ok(api.orderAgreements.list, { params: { id: orderId } });

      const first = await list();
      expect(first.items).toHaveLength(1);
      const [agreement] = first.items;
      expect(agreement).toMatchObject({
        itemId: item.id,
        fileId: item.fileId,
        fileRemoved: false,
        rereadRequestedAt: null,
      });
      const [reading] = agreement?.readings ?? [];
      expect(reading?.text).toContain(account);
      // The order was saved for another name than the agreement shows; the account agrees.
      expect(reading?.differences).toContainEqual({
        field: 'customerName',
        read: 'Test Customer',
        saved: 'Jane Example',
      });
      expect(reading?.differences.map((difference) => difference.field)).not.toContain(
        'accountNumber',
      );
      const viewed = await world.app.prisma.auditLog.count({
        where: { action: 'agreement.text_viewed', entityId: orderId },
      });
      expect(viewed).toBe(1);

      // Only the Super Admin holds the permission at first, and other orders are not found.
      const admin = await world.as('admin');
      expect((await admin.fails(api.orderAgreements.list, { params: { id: orderId } })).code).toBe(
        'forbidden',
      );
      const other = await createOrder();
      expect(
        (
          await owner.fails(api.orderAgreements.reread, {
            params: { id: other.id, itemId: item.id },
          })
        ).code,
      ).toBe('not_found');

      const asked = await owner.ok(api.orderAgreements.reread, {
        params: { id: orderId, itemId: item.id },
      });
      expect(asked.rereadRequestedAt).not.toBeNull();
      await owner.ok(api.orderAgreements.reread, { params: { id: orderId, itemId: item.id } });
      const requests = await world.app.prisma.auditLog.count({
        where: { action: 'agreement.reread_requested', entityId: item.id },
      });
      expect(requests).toBe(1);

      await world.runJobs();
      const after = await list();
      expect(after.items[0]).toMatchObject({ rereadRequestedAt: null, rereadError: null });
      expect(after.items[0]?.readings).toHaveLength(2);
      // The confirmed agreement and its order are untouched by the new reading.
      expect(await read(item.id)).toMatchObject({ status: 'confirmed', orderId });
      const order = await owner.ok(api.orders.get, { params: { id: orderId } });
      expect(order.customer.name).toBe('Jane Example');
      // The item keeps the reading it was confirmed from.
      expect((await read(item.id)).method).toBe('text');

      expect(
        (await owner.fails(api.orderAgreements.list, { params: { id: missingId } })).code,
      ).toBe('not_found');
      // A file removed under the retention rules cannot be read again.
      await world.app.prisma.storedFile.update({
        where: { id: item.fileId },
        data: { purgedAt: new Date() },
      });
      expect(
        (
          await owner.fails(api.orderAgreements.reread, {
            params: { id: orderId, itemId: item.id },
          })
        ).code,
      ).toBe('agreement_file_removed');
    });

    it('refuses a K number as an order number while its meaning is unconfirmed', async () => {
      const refused = await owner.fails(api.orders.create, {
        body: orderBody({ orderNumber: 'K1234567' }),
      });
      expect(refused.code).toBe('validation_failed');
      expect(refused.issues?.[0]).toMatchObject({
        path: 'orderNumber',
        message: 'A K number is saved as an order number only once Business rules say so',
      });
    });

    it('shows a role with masked contact details only its own uploads', async () => {
      const batch = await newBatch();
      const theirs = await uploadPdf(batch.id, textPdf(['Owner upload']));
      expect(
        (await dataEntry.fails(api.agreements.get, { params: { id: theirs.body.id } })).code,
      ).toBe('not_found');
      const file = await dataEntry.raw({ method: 'GET', url: `/files/${theirs.body.fileId}` });
      expect(file.status).toBe(404);
      const ownBatch = await newBatch(dataEntry);
      const own = await uploadPdf(ownBatch.id, textPdf(['Own upload']), dataEntry);
      expect((await read(own.body.id, dataEntry)).id).toBe(own.body.id);
    });
  });

  describe('deleting orders', () => {
    it('deletes a settled order, lists it and restores it', async () => {
      const draft = await createOrder({ status: 'draft' });
      const stale = await owner.fails(
        api.orders.remove,
        { params: { id: draft.id }, body: { reason: 'Entered twice' } },
        { version: draft.version + 1 },
      );
      expect(stale.code).toBe('version_conflict');
      await owner.ok(
        api.orders.remove,
        { params: { id: draft.id }, body: { reason: 'Entered twice' } },
        { version: draft.version },
      );
      expect((await owner.fails(api.orders.get, { params: { id: draft.id } })).code).toBe(
        'not_found',
      );
      const deleted = await owner.ok(api.orders.deleted, { query: { limit: 200 } });
      expect(deleted.items.find((row) => row.id === draft.id)).toMatchObject({
        reason: 'Entered twice',
        deletedBy: { name: 'Test super_admin' },
      });
      const restored = await owner.ok(api.orders.restore, {
        params: { id: draft.id },
        body: { reason: 'Was real' },
      });
      expect(restored.id).toBe(draft.id);
      expect(
        (await owner.fails(api.orders.restore, { params: { id: draft.id }, body: { reason: 'x' } }))
          .code,
      ).toBe('not_found');
    });

    it('applies rule R7 when the account was taken while the order was deleted', async () => {
      const first = await createOrder({ status: 'draft' });
      await owner.ok(
        api.orders.remove,
        { params: { id: first.id }, body: { reason: 'Entered twice' } },
        { version: first.version },
      );
      await createOrder({ status: 'draft', accountNumber: first.accountNumber });
      const refused = await owner.fails(api.orders.restore, {
        params: { id: first.id },
        body: { reason: 'Was real' },
      });
      expect(refused.code).toBe('duplicate_account');
      const restored = await owner.ok(api.orders.restore, {
        params: { id: first.id },
        body: { reason: 'Was real', duplicateReason: 'Second line on the account' },
      });
      expect(restored.id).toBe(first.id);
    });

    it('refuses to delete an order that may still earn', async () => {
      const installed = await install();
      const refused = await owner.fails(
        api.orders.remove,
        { params: { id: installed.id }, body: { reason: 'Mistake' } },
        { version: installed.version },
      );
      expect(refused.code).toBe('order_not_deletable');
      const forbidden = await dataEntry.fails(
        api.orders.remove,
        { params: { id: installed.id }, body: { reason: 'Mistake' } },
        { version: installed.version },
      );
      expect(forbidden.code).toBe('forbidden');
    });
  });
  describe('leads and website', () => {
    let phones = 100;
    const nextPhone = () =>
      `604 555 ${provider === 'mysql' ? '2' : '1'}${String((phones += 1)).padStart(3, '0')}`;
    const website = () => {
      const client = world.client();
      client.origin = WEBSITE_ORIGIN;
      return client;
    };
    const leadForm = (change: object = {}) => ({
      name: 'Sam Tester',
      phone: nextPhone(),
      email: `sam-${phones}@example.com`,
      postalCode: 'v6b1a1',
      serviceInterest: 'internet',
      consent: true as const,
      sourcePage: 'https://www.example.com/internet',
      utm: { source: 'google', medium: 'cpc', campaign: 'winter' },
      // Issued 15 seconds ago, as if a person took that long to fill the form in.
      formToken: issueFormToken(APP_SECRET, new Date(Date.now() - 15_000)),
      ...change,
    });
    const newestLead = async () => {
      const { items } = await owner.ok(api.leads.list, { query: { limit: 1 } });
      const lead = items[0];
      if (!lead) throw new Error('No lead');
      return owner.ok(api.leads.get, { params: { id: lead.id } });
    };

    it('takes the website form and emails the owners without contact details', async () => {
      const form = leadForm();
      const reply = await website().ok(api.publicSite.submitLead, { body: form });
      expect(reply.message).toMatch(/Thank you/);
      const lead = await newestLead();
      expect(lead).toMatchObject({
        channel: 'website',
        name: 'Sam Tester',
        postalCode: 'V6B 1A1',
        serviceInterest: 'internet',
        status: { code: 'new', stage: 'new' },
        utm: { source: 'google', medium: 'cpc', campaign: 'winter' },
        sourcePage: 'https://www.example.com/internet',
        duplicateOfId: null,
      });
      expect(lead.phone).toMatch(/^••• ••• \d{4}$/);
      expect(lead.consentText).toMatch(/agree to be contacted/);
      expect(lead.consentAt).not.toBeNull();

      const message = await world.app.prisma.outboxMessage.findFirstOrThrow({
        where: { topic: 'lead.created', payload: { equals: { leadId: lead.id } } },
      });
      expect(message.status).toBe('pending');
      await world.runJobs();
      const sent = await world.app.prisma.outboxMessage.findUniqueOrThrow({
        where: { id: message.id },
      });
      expect(sent).toMatchObject({ status: 'sent', attempts: 1 });
      const email = world.mail.find((item) => item.text.includes(`/leads/${lead.id}`));
      expect(email?.subject).toBe('New lead in the CRM');
      expect(email?.text).not.toMatch(/Sam|Tester|V6B|555/);
    });

    it('answers bots like people and saves nothing', async () => {
      const before = await world.app.prisma.lead.count();
      await website().ok(api.publicSite.submitLead, { body: leadForm({ website: 'http://spam' }) });
      const { token } = await website().ok(api.publicSite.formToken);
      await website().ok(api.publicSite.submitLead, { body: leadForm({ formToken: token }) });
      const forged = `${Date.now() - 60_000}.${'0'.repeat(32)}`;
      await website().ok(api.publicSite.submitLead, { body: leadForm({ formToken: forged }) });
      const stale = issueFormToken(APP_SECRET, new Date(Date.now() - 2 * 86_400_000));
      await website().ok(api.publicSite.submitLead, { body: leadForm({ formToken: stale }) });
      expect(await world.app.prisma.lead.count()).toBe(before);
    });

    it('lets only the website origin call the public endpoints from a browser', async () => {
      const preflight = (url: string, origin: string) =>
        world.app.nest.inject({
          method: 'OPTIONS',
          url,
          headers: {
            origin,
            'access-control-request-method': 'POST',
            'access-control-request-headers': 'content-type',
          },
        });
      const allowed = await preflight('/api/v1/public/leads', WEBSITE_ORIGIN);
      expect(allowed.headers['access-control-allow-origin']).toBe(WEBSITE_ORIGIN);
      const stranger = await preflight('/api/v1/public/leads', 'https://evil.example.net');
      expect(stranger.headers['access-control-allow-origin']).toBeUndefined();
      const admin = await preflight('/api/v1/leads', WEBSITE_ORIGIN);
      expect(admin.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('checks the form fields', async () => {
      const phone = await website().fails(api.publicSite.submitLead, {
        body: leadForm({ phone: '12' }),
      });
      expect(phone.issues?.[0]?.path).toBe('phone');
      const postal = await website().fails(api.publicSite.submitLead, {
        body: leadForm({ postalCode: '90210' }),
      });
      expect(postal.issues?.[0]?.path).toBe('postalCode');
      const consent = await website().fails(api.publicSite.submitLead, {
        body: leadForm({ consent: false }),
      });
      expect(consent.issues?.[0]?.path).toBe('consent');
      const service = await website().fails(api.publicSite.submitLead, {
        body: leadForm({ serviceInterest: 'satellite' }),
      });
      expect(service.issues?.[0]?.path).toBe('serviceInterest');
    });

    it('lets the website send only the public form', async () => {
      const refused = await website().fails(api.leads.create, {
        body: { name: 'X', phone: nextPhone() },
      });
      expect(refused.code).toBe('origin_not_allowed');
      const stranger = world.client();
      stranger.origin = 'https://evil.example.net';
      const blocked = await stranger.fails(api.publicSite.submitLead, { body: leadForm() });
      expect(blocked.code).toBe('origin_not_allowed');
    });

    it('flags a repeat phone or email as a duplicate of the first lead', async () => {
      const phone = nextPhone();
      const first = await owner.ok(api.leads.create, {
        body: { name: 'First Caller', phone, email: `repeat-${provider}@example.com` },
      });
      const byPhone = await owner.ok(api.leads.create, {
        body: { name: 'Second Caller', phone: phone.replace(/ /g, '-') },
      });
      expect(byPhone.duplicateOfId).toBe(first.id);
      const byEmail = await owner.ok(api.leads.create, {
        body: { name: 'Third Caller', phone: nextPhone(), email: `REPEAT-${provider}@example.com` },
      });
      expect(byEmail.duplicateOfId).toBe(first.id);
      const original = await owner.ok(api.leads.get, { params: { id: first.id } });
      expect(original.duplicates.map((lead) => lead.id)).toEqual([byPhone.id, byEmail.id]);
      const flagged = await owner.ok(api.leads.list, { query: { duplicates: 'true', limit: 200 } });
      expect(flagged.items.map((lead) => lead.id)).toEqual(
        expect.arrayContaining([byPhone.id, byEmail.id]),
      );
      expect(flagged.items.map((lead) => lead.id)).not.toContain(first.id);
    });

    it('shows contact details only through an audited reveal', async () => {
      const phone = nextPhone();
      const lead = await owner.ok(api.leads.create, {
        body: { name: 'Reveal Me', phone, address: '12 Main St, Vancouver BC' },
      });
      expect(lead.address).toBe('Hidden');
      const shown = await owner.ok(api.leads.reveal, { params: { id: lead.id } });
      expect(shown.phone).toBe(`+1${phone.replace(/\D/g, '')}`);
      expect(shown.address).toBe('12 Main St, Vancouver BC');
      const entry = await world.app.prisma.auditLog.findFirst({
        where: { action: 'lead.revealed', entityId: lead.id },
      });
      expect(entry).not.toBeNull();
      expect((await dataEntry.fails(api.leads.list, {})).code).toBe('forbidden');
      expect((await dataEntry.fails(api.leads.reveal, { params: { id: lead.id } })).code).toBe(
        'forbidden',
      );
    });

    it('moves a lead between statuses but converts only with an order', async () => {
      const lead = await owner.ok(api.leads.create, {
        body: { name: 'Mover', phone: nextPhone() },
      });
      const { items: statuses } = await owner.ok(api.leadStatuses.list);
      const id = (code: string) => statuses.find((status) => status.code === code)?.id ?? '';
      const moved = await owner.ok(
        api.leads.update,
        {
          params: { id: lead.id },
          body: { statusId: id('follow_up'), followUpOn: addDays(today, -1) },
        },
        { version: lead.version },
      );
      expect(moved).toMatchObject({ status: { code: 'follow_up' }, followUpOverdue: true });
      const counts = await owner.ok(api.leads.counts);
      expect(counts.overdue).toBeGreaterThanOrEqual(1);
      const overdue = await owner.ok(api.leads.list, {
        query: { followUp: 'overdue', limit: 200 },
      });
      expect(overdue.items.map((item) => item.id)).toContain(lead.id);

      const converted = await owner.fails(
        api.leads.update,
        { params: { id: lead.id }, body: { statusId: id('converted') } },
        { version: moved.version },
      );
      expect(converted.code).toBe('transition_not_allowed');
      const stale = await owner.fails(
        api.leads.update,
        { params: { id: lead.id }, body: { name: 'Stale' } },
        { version: lead.version },
      );
      expect(stale.code).toBe('version_conflict');

      const noted = await owner.ok(api.leads.addNote, {
        params: { id: lead.id },
        body: { body: 'Called, wants a quote' },
      });
      expect(noted.notes.map((note) => note.body)).toEqual(['Called, wants a quote']);
    });

    it('reports the lead funnel by service and source, for users who see leads', async () => {
      const service = `Funnel ${provider}`;
      const make = (name: string) =>
        owner.ok(api.leads.create, {
          body: { name, phone: nextPhone(), serviceInterest: service },
        });
      // One lead stays new, one is being worked, one becomes an order.
      const [, called, bought] = [
        await make('Funnel Waiting'),
        await make('Funnel Called'),
        await make('Funnel Bought'),
      ];
      const { items: statuses } = await owner.ok(api.leadStatuses.list);
      const working = statuses.find((status) => status.stage === 'working')?.id ?? '';
      await owner.ok(
        api.leads.update,
        { params: { id: called.id }, body: { statusId: working } },
        { version: called.version },
      );
      await createOrder({ leadId: bought.id, status: 'draft' });
      const range = { from: today, to: today };
      const byService = await owner.ok(api.reports.leadFunnel, {
        query: { ...range, by: 'service' },
      });
      expect(byService.items.find((row) => row.name === service)).toEqual({
        name: service,
        leads: 3,
        contacted: 2,
        converted: 1,
        contactRate: 2 / 3,
        conversionRate: 1 / 3,
      });
      const bySource = await owner.ok(api.reports.leadFunnel, {
        query: { ...range, by: 'source' },
      });
      expect(bySource.items.find((row) => row.name === 'Added by hand')?.leads).toBeGreaterThan(2);
      // A day before the leads arrived holds none of them.
      const before = await owner.ok(api.reports.leadFunnel, {
        query: { from: addDays(today, -3), to: addDays(today, -1), by: 'service' },
      });
      expect(before.items.find((row) => row.name === service)).toBeUndefined();
      expect(
        (await finance.fails(api.reports.leadFunnel, { query: { ...range, by: 'service' } })).code,
      ).toBe('forbidden');
      const csv = await owner.ok(api.reports.exportReport, {
        query: { ...range, report: 'lead-funnel', by: 'service' },
      });
      expect(csv).toContain('Service,Leads,Contacted,Converted,Contact rate,Conversion rate');
      expect(csv).toContain(`${service},3,2,1,0.6667,0.3333`);
      expect(
        (
          await finance.fails(api.reports.exportReport, {
            query: { ...range, report: 'lead-funnel', by: 'service' },
          })
        ).code,
      ).toBe('forbidden');
    });

    it('converts a lead into an order, once', async () => {
      const lead = await owner.ok(api.leads.create, {
        body: { name: 'Buyer', phone: nextPhone() },
      });
      const order = await createOrder({ leadId: lead.id, status: 'draft' });
      const detail = await owner.ok(api.orders.get, { params: { id: order.id } });
      expect(detail.leadId).toBe(lead.id);
      const converted = await owner.ok(api.leads.get, { params: { id: lead.id } });
      expect(converted).toMatchObject({
        convertedOrderId: order.id,
        status: { stage: 'converted' },
      });

      const again = await owner.fails(api.orders.create, { body: orderBody({ leadId: lead.id }) });
      expect(again.issues?.[0]?.path).toBe('leadId');
      const { items: statuses } = await owner.ok(api.leadStatuses.list);
      const closed = statuses.find((status) => status.stage === 'closed')?.id ?? '';
      const final = await owner.fails(
        api.leads.update,
        { params: { id: lead.id }, body: { statusId: closed } },
        { version: converted.version },
      );
      expect(final.code).toBe('lead_converted');

      const latest = await owner.ok(api.orders.get, { params: { id: order.id } });
      await owner.ok(
        api.orders.remove,
        { params: { id: order.id }, body: { reason: 'Entered twice' } },
        { version: latest.version },
      );
      const reopened = await owner.ok(api.leads.get, { params: { id: lead.id } });
      expect(reopened).toMatchObject({
        convertedOrderId: null,
        convertedAt: null,
        status: { stage: 'working' },
      });
      const renamed = await owner.ok(
        api.leads.update,
        { params: { id: lead.id }, body: { name: 'Renamed Person' } },
        { version: reopened.version },
      );
      const entry = await world.app.prisma.auditLog.findFirstOrThrow({
        where: { action: 'lead.updated', entityId: lead.id },
        orderBy: { id: 'desc' },
      });
      expect(entry.diff).toEqual({ name: { changed: true } });
      expect(renamed.name).toBe('Renamed Person');
    });

    it('shows a narrowed user only the leads assigned to them', async () => {
      const employee = await world.createUser('employee', { access: { orderScope: 'assigned' } });
      const client = world.client();
      await client.ok(api.auth.signIn, { body: { email: employee.email, password: PASSWORD } });
      const mine = await owner.ok(api.leads.create, {
        body: { name: 'Mine', phone: nextPhone(), assignedUserId: employee.id },
      });
      const other = await owner.ok(api.leads.create, {
        body: { name: 'Other', phone: nextPhone() },
      });
      const { items } = await client.ok(api.leads.list, { query: { limit: 200 } });
      expect(items.map((lead) => lead.id)).toEqual([mine.id]);
      expect((await client.fails(api.leads.get, { params: { id: other.id } })).code).toBe(
        'not_found',
      );
      const assignees = await owner.ok(api.leads.assignees);
      expect(assignees.items.map((user) => user.id)).toContain(employee.id);
      const own = await client.ok(api.leads.create, {
        body: { name: 'Walk-in', phone: nextPhone() },
      });
      expect(own.assignedUser?.id).toBe(employee.id);
      const colleague = await world.createUser('employee');
      const elsewhere = await client.fails(api.leads.create, {
        body: { name: 'Walk-in', phone: nextPhone(), assignedUserId: colleague.id },
      });
      expect(elsewhere.issues?.[0]?.path).toBe('assignedUserId');

      const off = await world.createUser('employee', { access: { canViewLeads: false } });
      const blocked = world.client();
      await blocked.ok(api.auth.signIn, { body: { email: off.email, password: PASSWORD } });
      expect((await blocked.fails(api.leads.list, {})).code).toBe('forbidden');
      const refused = await owner.fails(api.leads.create, {
        body: { name: 'Nobody', phone: nextPhone(), assignedUserId: off.id },
      });
      expect(refused.issues?.[0]?.path).toBe('assignedUserId');
    });

    it('keeps one default lead status per stage', async () => {
      const added = await owner.ok(api.leadStatuses.create, {
        body: { code: `callback_${provider}`, name: 'Callback booked', stage: 'working' },
      });
      expect(added).toMatchObject({ stage: 'working', isDefault: false, active: true });
      const { items } = await owner.ok(api.leadStatuses.list);
      const newDefault = items.find((status) => status.code === 'new');
      const refused = await owner.fails(
        api.leadStatuses.update,
        { params: { id: newDefault?.id ?? '' }, body: { active: false } },
        { version: newDefault?.version ?? 0 },
      );
      expect(refused.code).toBe('status_is_default');
    });

    it('keeps prices in one place and shows only current plans', async () => {
      const plan = await owner.ok(api.pricingPlans.create, {
        body: {
          category: 'internet',
          name: `Internet 1.5 Gbps ${provider}`,
          label: '1.5 Gbps',
          monthlyPriceCents: 9500,
          promoPriceCents: 7000,
          promoEndsOn: addDays(today, 30),
          features: ['Unlimited usage'],
          badge: 'Most popular',
        },
      });
      expect(plan).toMatchObject({ shown: true, currency: 'CAD', monthlyPriceCents: 9500 });
      const tooHigh = await owner.fails(
        api.pricingPlans.update,
        { params: { id: plan.id }, body: { promoPriceCents: 9900 } },
        { version: plan.version },
      );
      expect(tooHigh.issues?.[0]?.path).toBe('promoPriceCents');
      const { items: products } = await owner.ok(api.reference.products);
      const product = products[0];
      if (!product) throw new Error('No product');
      const linked = await owner.ok(
        api.pricingPlans.update,
        { params: { id: plan.id }, body: { productId: product.id, monthlyPriceCents: 9900 } },
        { version: plan.version },
      );
      // A PATCH changes only what it names: the promo, features and badge stay.
      const renamed = await owner.ok(
        api.pricingPlans.update,
        { params: { id: plan.id }, body: { name: `Internet 1.5 Gig ${provider}` } },
        { version: linked.version },
      );
      expect(renamed).toMatchObject({
        name: `Internet 1.5 Gig ${provider}`,
        monthlyPriceCents: 9900,
        promoPriceCents: 7000,
        features: ['Unlimited usage'],
        badge: 'Most popular',
        productId: product.id,
        active: true,
      });
      const priced = await world.app.prisma.auditLog.findFirstOrThrow({
        where: { action: 'pricing_plan.updated', entityId: plan.id },
        orderBy: { id: 'asc' },
      });
      expect(priced.diff).toMatchObject({ monthlyPriceCents: { from: 9500, to: 9900 } });
      const ended = await owner.ok(api.pricingPlans.create, {
        body: {
          category: 'tv',
          name: `Old TV ${provider}`,
          monthlyPriceCents: 4000,
          promoPriceCents: 3000,
          promoEndsOn: addDays(today, -1),
        },
      });
      const expired = await owner.ok(api.pricingPlans.create, {
        body: {
          category: 'tv',
          name: `Gone TV ${provider}`,
          monthlyPriceCents: 4000,
          validUntil: addDays(today, -1),
        },
      });
      expect(expired.shown).toBe(false);

      const site = await world.client().ok(api.publicSite.site);
      const shown = new Map(site.plans.map((item) => [item.id, item]));
      expect(shown.get(plan.id)).toMatchObject({ promoPriceCents: 7000, badge: 'Most popular' });
      expect(shown.get(plan.id)?.monthlyPriceCents).toBe(9900);
      expect(shown.get(ended.id)).toMatchObject({ promoPriceCents: null, promoEndsOn: null });
      expect(shown.has(expired.id)).toBe(false);
      expect((await auditorCannot(api.pricingPlans.list)).code).toBe('forbidden');
    });

    const auditorCannot = (endpoint: typeof api.pricingPlans.list) => auditor.fails(endpoint, {});

    it('keeps a message that cannot be sent, and sends it again on request', async () => {
      const broken = await world.app.prisma.outboxMessage.create({
        data: { topic: 'no.such.topic', payload: {} },
      });
      await world.runJobs();
      const summary = await owner.ok(api.outbox.summary);
      const failed = summary.failedItems.find((item) => item.id === broken.id);
      expect(failed).toMatchObject({ status: 'failed', attempts: 1 });
      expect(failed?.lastError).toMatch(/Unknown topic/);
      const retried = await owner.ok(api.outbox.retry, { params: { id: broken.id } });
      expect(retried).toMatchObject({ status: 'pending', attempts: 0 });
      expect((await owner.fails(api.outbox.retry, { params: { id: broken.id } })).code).toBe(
        'not_found',
      );
      expect((await finance.fails(api.outbox.summary, {})).code).toBe('forbidden');
    });

    it('builds pages from blocks, keeps every revision and publishes on request', async () => {
      const starter = await owner.ok(api.cmsPages.addStarter);
      const again = await owner.ok(api.cmsPages.addStarter);
      expect(again.created).toEqual([]);
      const listed = await owner.ok(api.cmsPages.list);
      expect(listed.missingStarterPages).toEqual([]);
      const home = listed.items.find((page) => page.slug === 'home');
      if (!home) throw new Error('No home page');
      expect(starter.created).toContain('home');
      expect(home.published).toBe(false);
      expect(
        (await world.client().fails(api.publicPages.get, { params: { slug: 'home' } })).code,
      ).toBe('not_found');

      const page = await owner.ok(api.cmsPages.get, { params: { id: home.id } });
      const hero = page.blocks[0];
      if (hero?.type !== 'hero') throw new Error('The home page starts with a hero');
      const before = world.revalidations.length;
      const published = await owner.ok(
        api.cmsPages.save,
        {
          params: { id: home.id },
          body: {
            ...page,
            published: true,
            blocks: [{ ...hero, headline: `Fast internet ${provider}` }, ...page.blocks.slice(1)],
          },
        },
        { version: page.version },
      );
      expect(published.version).toBe(page.version + 1);
      const shown = await world.client().ok(api.publicPages.get, { params: { slug: 'home' } });
      expect(shown.blocks[0]).toMatchObject({
        type: 'hero',
        headline: `Fast internet ${provider}`,
      });
      const site = await world.client().ok(api.publicSite.site);
      expect(site.pages.map((link) => link.slug)).toContain('home');

      await world.runJobs();
      expect(world.revalidations.slice(before)).toContainEqual({
        secret: REVALIDATE_SECRET,
        paths: ['/'],
      });

      const stale = await owner.fails(
        api.cmsPages.save,
        { params: { id: home.id }, body: { ...page, title: 'Stale' } },
        { version: page.version },
      );
      expect(stale.code).toBe('version_conflict');
      const internet = listed.items.find((item) => item.slug === 'internet');
      const taken = await owner.fails(
        api.cmsPages.save,
        { params: { id: internet?.id ?? '' }, body: { ...page, slug: 'home' } },
        { version: internet?.version ?? 0 },
      );
      expect(taken.code).toBe('already_exists');
      const badLink = await owner.fails(api.cmsPages.create, {
        body: {
          slug: `promo-${provider}`,
          title: 'Promo',
          blocks: [{ type: 'cta', headline: 'Go', ctaLabel: 'Go', href: 'javascript:alert(1)' }],
        },
      });
      expect(badLink.issues?.[0]?.path).toBe('blocks.0.href');
      // "//host" is another website to a browser, so it is not a page path.
      const otherSite = await owner.fails(api.cmsPages.create, {
        body: {
          slug: `promo-${provider}`,
          title: 'Promo',
          blocks: [{ type: 'cta', headline: 'Go', ctaLabel: 'Go', href: '//example.com' }],
        },
      });
      expect(otherSite.issues?.[0]?.path).toBe('blocks.0.href');
      // MySQL stores titles in 191 characters, so both databases refuse a longer one.
      const longTitle = await owner.fails(api.cmsPages.create, {
        body: { slug: `promo-${provider}`, title: 'T'.repeat(192), blocks: [] },
      });
      expect(longTitle.issues?.[0]?.path).toBe('title');
      // The website serves the order status page itself; a CMS page there would never show.
      const reserved = await owner.fails(api.cmsPages.create, {
        body: { slug: 'order-status', title: 'Order status', blocks: [] },
      });
      expect(reserved.issues?.[0]?.path).toBe('slug');
      const moved = await owner.fails(
        api.cmsPages.save,
        { params: { id: home.id }, body: { ...published, slug: `start-${provider}` } },
        { version: published.version },
      );
      expect(moved.issues?.[0]?.path).toBe('slug');
      // A save states whether the page is live; leaving it out would unpublish it silently.
      const unstated = await owner.fails(
        api.cmsPages.save,
        { params: { id: home.id }, body: { ...published, published: undefined as never } },
        { version: published.version },
      );
      expect(unstated.issues?.map((issue) => issue.path)).toContain('published');

      const { items: revisions } = await owner.ok(api.cmsPages.revisions, {
        params: { id: home.id },
      });
      expect(revisions.map((item) => item.version)).toEqual([published.version, page.version]);
      const newest = await owner.ok(api.cmsPages.revisions, {
        params: { id: home.id },
        query: { limit: 1 },
      });
      expect(newest.items.map((item) => item.version)).toEqual([published.version]);
      const older = await owner.ok(api.cmsPages.revisions, {
        params: { id: home.id },
        query: { limit: 1, cursor: newest.nextCursor ?? '' },
      });
      expect(older.items.map((item) => item.version)).toEqual([page.version]);
      const first = await owner.ok(api.cmsPages.revision, {
        params: { id: home.id, version: page.version },
      });
      expect(first.content.published).toBe(false);
      expect(first.content.blocks[0]).toMatchObject({ headline: hero.headline });
      expect((await auditor.fails(api.cmsPages.list, {})).code).toBe('forbidden');
    });

    it('versions the website settings and switches Turnstile on', async () => {
      const current = await owner.ok(api.siteSettings.get);
      const base = current.settings;
      const saved = await owner.ok(
        api.siteSettings.save,
        {
          body: {
            ...base,
            legalName: 'Prime Connect Inc.',
            turnstileSiteKey: 'site-key',
            leadForm: { ...base.leadForm, notifyEmails: ['owner@example.com'] },
          },
        },
        { version: current.version },
      );
      expect(saved.version).toBe(current.version + 1);
      const settingsAudit = await world.app.prisma.auditLog.findFirstOrThrow({
        where: { action: 'site_settings.saved', entityId: String(saved.version) },
      });
      expect(JSON.stringify(settingsAudit.diff)).not.toContain('owner@example.com');
      const stale = await owner.fails(
        api.siteSettings.save,
        { body: base },
        { version: current.version },
      );
      expect(stale.code).toBe('version_conflict');

      const site = await world.client().ok(api.publicSite.site);
      expect(site.settings).toMatchObject({
        legalName: 'Prime Connect Inc.',
        dealerLabel: 'Rogers Authorized Dealer',
        turnstileSiteKey: 'site-key',
      });
      expect(site.settings.leadForm).not.toHaveProperty('notifyEmails');

      const failed = await website().fails(api.publicSite.submitLead, {
        body: leadForm({ turnstileToken: 'wrong' }),
      });
      expect(failed.code).toBe('captcha_failed');
      await website().ok(api.publicSite.submitLead, {
        body: leadForm({ name: 'Human Visitor', turnstileToken: TURNSTILE_PASS }),
      });
      expect((await newestLead()).name).toBe('Human Visitor');

      await owner.ok(
        api.siteSettings.save,
        { body: { ...saved.settings, turnstileSiteKey: null } },
        { version: saved.version },
      );
    });
  });

  describe('order status page and agent applications', () => {
    const website = () => {
      const client = world.client();
      client.origin = WEBSITE_ORIGIN;
      return client;
    };
    const spam = () => ({ formToken: issueFormToken(APP_SECRET, new Date(Date.now() - 15_000)) });
    const turnOn = async (change: { statusLookup?: boolean; recruitment?: boolean }) => {
      const current = await owner.ok(api.siteSettings.get);
      const base = current.settings;
      await owner.ok(
        api.siteSettings.save,
        {
          body: {
            ...base,
            statusLookup: { ...base.statusLookup, enabled: change.statusLookup ?? false },
            recruitment: { ...base.recruitment, enabled: change.recruitment ?? false },
          },
        },
        { version: current.version },
      );
    };
    // Each test looks up from its own address, so one test's failures never lock another.
    let clientNumber = 0;
    let client = '198.51.100.0';
    beforeEach(() => {
      clientNumber += 1;
      client = `198.51.100.${clientNumber}`;
    });
    const lookup = (accountNumber: string, postalCode = 'T2T 2T2', ip = client) => {
      const request = toHttpRequest(api.publicServices.lookupStatus, {
        body: { accountNumber, postalCode, ...spam() },
      });
      return website().raw({ ...request, headers: { ...request.headers, 'x-forwarded-for': ip } });
    };
    const application = (change: object = {}) => ({
      name: 'Riley Recruit',
      phone: '403 555 0199',
      email: 'Riley@Example.test',
      city: 'Calgary',
      experience: 'Two years of door-to-door sales',
      consent: true as const,
      sourcePage: 'https://www.example.com/become-an-agent',
      ...spam(),
      ...change,
    });

    it('stays off until the website settings turn each form on', async () => {
      await turnOn({});
      const off = await website().fails(api.publicServices.lookupStatus, {
        body: { accountNumber: nextAccount(), postalCode: 'T2T 2T2', ...spam() },
      });
      expect(off.code).toBe('not_found');
      const closed = await website().fails(api.publicServices.apply, { body: application() });
      expect(closed.code).toBe('not_found');
      const site = await world.client().ok(api.publicSite.site);
      expect(site.settings.statusLookup.enabled).toBe(false);
    });

    it('shows the stage of an order without any personal detail', async () => {
      await turnOn({ statusLookup: true });
      const account = nextAccount();
      const { id } = await createOrder({ accountNumber: account });
      const draft = nextAccount();
      await createOrder({ accountNumber: draft, status: 'draft' });

      const booked = await lookup(account.replace(/-/g, ' '), 't2t2t2');
      expect(booked.status).toBe(200);
      expect(booked.body).toEqual({
        found: true,
        orders: [{ stage: 'Order received', installDate: null }],
      });

      await move(id, 'scheduled', { installDate: today });
      const scheduled = await lookup(account);
      expect(scheduled.body).toEqual({
        found: true,
        orders: [{ stage: 'Installation booked', installDate: today }],
      });
      expect((await lookup(account, 'V6B 1A1')).body).toEqual({ found: false, orders: [] });
      expect((await lookup(draft)).body).toEqual({ found: false, orders: [] });
      expect((await lookup('not a number')).body).toEqual({ found: false, orders: [] });

      const logged = await world.app.prisma.statusLookup.findMany({
        orderBy: { createdAt: 'desc' },
        take: 5,
      });
      expect(JSON.stringify(logged)).not.toContain(account);
      expect(JSON.stringify(logged)).not.toContain(account.replace(/-/g, ''));
    });

    it('answers bots as not found and logs nothing', async () => {
      await turnOn({ statusLookup: true });
      const before = await world.app.prisma.statusLookup.count();
      const reply = await website().ok(api.publicServices.lookupStatus, {
        body: { accountNumber: nextAccount(), postalCode: 'T2T 2T2', ...spam(), website: 'x' },
      });
      expect(reply).toEqual({ found: false, orders: [] });
      expect(await world.app.prisma.statusLookup.count()).toBe(before);
    });

    it('refuses an account after five wrong postal codes in an hour', async () => {
      await turnOn({ statusLookup: true });
      const account = nextAccount();
      await createOrder({ accountNumber: account });
      for (let attempt = 0; attempt < 5; attempt += 1) {
        expect((await lookup(account, 'V6B 1A1')).body).toMatchObject({ found: false });
      }
      const locked = await lookup(account);
      expect(locked.status).toBe(429);
      expect((locked.body as { code: string }).code).toBe('rate_limited');
      // Other accounts from the same address are still answered.
      const other = nextAccount();
      await createOrder({ accountNumber: other });
      expect((await lookup(other)).body).toMatchObject({ found: true });
      // The lock holds from any address, so guessing cannot move to another one.
      expect((await lookup(account, 'T2T 2T2', '203.0.113.200')).status).toBe(429);
    });

    it('counts tries sent at the same moment against each other', async () => {
      await turnOn({ statusLookup: true });
      const account = nextAccount();
      const replies = await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          lookup(account, 'V6B 1A1', `203.0.113.${index + 1}`),
        ),
      );
      const answered = replies.filter((reply) => reply.status === 200).length;
      expect(answered).toBeLessThanOrEqual(5);
      expect(replies.every((reply) => reply.status === 200 || reply.status === 429)).toBe(true);
      expect((await lookup(account, 'V6B 1A1')).status).toBe(429);
    });

    it('refuses an address after twenty failed lookups, whatever the account', async () => {
      await turnOn({ statusLookup: true });
      for (let attempt = 0; attempt < 20; attempt += 1) {
        expect((await lookup(nextAccount(), 'V6B 1A1')).status).toBe(200);
      }
      const account = nextAccount();
      await createOrder({ accountNumber: account });
      expect((await lookup(account)).status).toBe(429);
      expect((await lookup(account, 'T2T 2T2', '203.0.113.250')).body).toMatchObject({
        found: true,
      });
    });

    it('takes the limits from the business rules', async () => {
      await turnOn({ statusLookup: true });
      const { items } = await owner.ok(api.policies.list);
      const current = items.find((item) => item.effectiveFrom <= today) ?? items[0];
      if (!current) throw new Error('No policy');
      const publish = (statusLookup: typeof current.config.statusLookup, reason: string) =>
        owner.ok(api.policies.create, {
          body: { effectiveFrom: today, reason, config: { ...current.config, statusLookup } },
        });
      await publish({ ...current.config.statusLookup, failuresPerAccount: 1 }, 'Stricter lookups');
      try {
        const account = nextAccount();
        await createOrder({ accountNumber: account });
        expect((await lookup(account, 'V6B 1A1')).status).toBe(200);
        expect((await lookup(account)).status).toBe(429);
      } finally {
        await publish(current.config.statusLookup, 'Usual lookups');
      }
    });

    it('takes agent applications into the inbox', async () => {
      await turnOn({ recruitment: true });
      const reply = await website().ok(api.publicServices.apply, { body: application() });
      expect(reply.message).toMatch(/Thank you for applying/);
      await website().ok(api.publicServices.apply, {
        body: application({ name: 'Bot Applicant', website: 'http://spam' }),
      });

      const { items } = await owner.ok(api.applicants.list, { query: { limit: 50, q: 'riley' } });
      expect(items).toHaveLength(1);
      const id = items[0]?.id ?? '';
      const detail = await owner.ok(api.applicants.get, { params: { id } });
      expect(detail).toMatchObject({
        name: 'Riley Recruit',
        phone: '+14035550199',
        email: 'riley@example.test',
        status: 'new',
        consentText: expect.stringContaining('selling as an agent'),
      });
      const bots = await owner.ok(api.applicants.list, {
        query: { limit: 50, q: 'bot applicant' },
      });
      expect(bots.items).toHaveLength(0);
      const received = await world.app.prisma.auditLog.count({
        where: { action: 'applicant.received', entityId: id },
      });
      expect(received).toBe(1);

      await world.runJobs();
      const email = world.mail.find((item) => item.text.includes(`/applicants/${id}`));
      expect(email?.subject).toBe('New agent application in the CRM');
      expect(email?.text).not.toMatch(/Riley|Recruit|riley@|403/);
      const message = await world.app.prisma.outboxMessage.findFirstOrThrow({
        where: { topic: 'notify.applicant_created', payload: { equals: { applicationId: id } } },
      });
      expect(message).toMatchObject({ status: 'sent', attempts: 1 });

      // An application deleted before the worker runs is not announced, and the message still
      // is marked skipped instead of failing again and again.
      await website().ok(api.publicServices.apply, {
        body: application({ name: 'Gone Applicant', email: 'gone@example.test' }),
      });
      const gone = await world.app.prisma.agentApplication.findFirstOrThrow({
        where: { email: 'gone@example.test' },
      });
      await world.app.prisma.agentApplication.update({
        where: { id: gone.id },
        data: { deletedAt: new Date() },
      });
      // A user who switched the email off is not sent it.
      const ownerEmail = (await owner.ok(api.auth.me)).user.email;
      await owner.ok(api.notifications.save, {
        body: { items: [{ kind: 'applicant_created', email: false }] },
      });
      await website().ok(api.publicServices.apply, {
        body: application({ name: 'Quiet Applicant', email: 'quiet@example.test' }),
      });
      const quiet = await world.app.prisma.agentApplication.findFirstOrThrow({
        where: { email: 'quiet@example.test' },
      });
      await world.runJobs();
      expect(world.mail.some((item) => item.text.includes(`/applicants/${gone.id}`))).toBe(false);
      expect(
        world.mail.some(
          (item) => item.to.includes(ownerEmail) && item.text.includes(`/applicants/${quiet.id}`),
        ),
      ).toBe(false);
      const statusOf = async (applicationId: string) =>
        (
          await world.app.prisma.outboxMessage.findFirstOrThrow({
            where: { topic: 'notify.applicant_created', payload: { equals: { applicationId } } },
          })
        ).status;
      expect(await statusOf(gone.id)).toBe('skipped');
      // Other users who manage applicants may still get it; either way it is settled.
      expect(['sent', 'skipped']).toContain(await statusOf(quiet.id));
      await owner.ok(api.notifications.save, {
        body: { items: [{ kind: 'applicant_created', email: true }] },
      });

      const invalidPhone = await website().fails(api.publicServices.apply, {
        body: application({ phone: '12' }),
      });
      expect(invalidPhone.code).toBe('validation_failed');
    });

    it('moves an application on, links its agent and keeps notes', async () => {
      await turnOn({ recruitment: true });
      await website().ok(api.publicServices.apply, {
        body: application({ name: 'Morgan Applicant', email: 'morgan@example.test' }),
      });
      const listed = await owner.ok(api.applicants.list, {
        query: { limit: 50, q: 'morgan', open: 'true' },
      });
      let item = await owner.ok(api.applicants.get, { params: { id: listed.items[0]?.id ?? '' } });

      expect((await dataEntry.fails(api.applicants.list, { query: { limit: 10 } })).code).toBe(
        'forbidden',
      );
      await auditor.ok(api.applicants.get, { params: { id: item.id } });
      const readOnly = await auditor.fails(
        api.applicants.update,
        { params: { id: item.id }, body: { status: 'reviewing' } },
        { version: item.version },
      );
      expect(readOnly.code).toBe('forbidden');

      const early = await owner.fails(
        api.applicants.update,
        { params: { id: item.id }, body: { agentId } },
        { version: item.version },
      );
      expect(early.code).toBe('invalid_reference');
      const auditorUser = await world.app.prisma.user.findFirstOrThrow({
        where: { roles: { some: { role: { code: 'auditor' } } } },
      });
      const notAllowed = await owner.fails(
        api.applicants.update,
        { params: { id: item.id }, body: { assignedUserId: auditorUser.id } },
        { version: item.version },
      );
      expect(notAllowed.code).toBe('invalid_reference');

      const agent = await owner.ok(api.reference.createAgent, {
        body: { code: `APPLICANT_${provider.toUpperCase()}`, displayName: 'Morgan Applicant' },
      });
      item = await owner.ok(
        api.applicants.update,
        { params: { id: item.id }, body: { status: 'accepted', agentId: agent.id } },
        { version: item.version },
      );
      expect(item).toMatchObject({ status: 'accepted', agent: { id: agent.id } });
      const stale = await owner.fails(
        api.applicants.update,
        { params: { id: item.id }, body: { status: 'declined' } },
        { version: item.version - 1 },
      );
      expect(stale.code).toBe('version_conflict');

      await website().ok(api.publicServices.apply, {
        body: application({ name: 'Second Applicant', email: 'second@example.test' }),
      });
      const second = (await owner.ok(api.applicants.list, { query: { limit: 50, q: 'second' } }))
        .items[0];
      const taken = await owner.fails(
        api.applicants.update,
        { params: { id: second?.id ?? '' }, body: { status: 'accepted', agentId: agent.id } },
        { version: second?.version ?? 1 },
      );
      expect(taken.code).toBe('already_exists');

      const unknown = await owner.fails(api.applicants.addNote, {
        params: { id: '01900000-0000-7000-8000-000000000000' },
        body: { body: 'Nobody' },
      });
      expect(unknown.code).toBe('not_found');
      const blank = await owner.fails(api.applicants.addNote, {
        params: { id: item.id },
        body: { body: '   ' },
      });
      expect(blank.code).toBe('validation_failed');
      const unversioned = await owner.raw(
        toHttpRequest(api.applicants.update, {
          params: { id: item.id },
          body: { status: 'declined' },
        }),
      );
      expect((unversioned.body as { code: string }).code).toBe('if_match_required');

      const noted = await owner.ok(api.applicants.addNote, {
        params: { id: item.id },
        body: { body: 'Called, starts Monday' },
      });
      expect(noted.notes.map((note) => note.body)).toEqual(['Called, starts Monday']);
      const closed = await owner.ok(api.applicants.list, {
        query: { limit: 50, q: 'morgan', open: 'false' },
      });
      expect(closed.items.map((entry) => entry.id)).toEqual([item.id]);
      const changed = await world.app.prisma.auditLog.findFirstOrThrow({
        where: { action: 'applicant.updated', entityId: item.id },
      });
      expect(JSON.stringify(changed.diff)).toContain('accepted');
    });
  });

  describe('API tokens', () => {
    const bearer = async <E extends Endpoint>(
      token: string,
      endpoint: E,
      request: Parameters<typeof toHttpRequest<E>>[1] = {},
      client = world.client(),
    ) => {
      const http = toHttpRequest(endpoint, request);
      return client.raw({
        ...http,
        headers: { ...http.headers, authorization: `Bearer ${token}` },
      });
    };
    const issue = (scopes: ApiTokenScope[], name = `Token ${provider}`) =>
      owner.ok(api.apiTokens.create, { body: { name, scopes, lifetimeDays: 30 } });

    it('reads within its scopes and nothing more', async () => {
      const { token, item } = await issue(['orders']);
      expect(token).toMatch(/^crm_[\w-]{43}$/);
      expect(item).toMatchObject({
        state: 'active',
        scopes: ['orders'],
        hint: `crm_…${token.slice(-4)}`,
      });
      const stored = await world.app.prisma.apiToken.findUniqueOrThrow({ where: { id: item.id } });
      expect(JSON.stringify(stored)).not.toContain(token);

      const orders = await bearer(token, api.orders.list, { query: { limit: 5 } });
      expect(orders.status).toBe(200);
      const leads = await bearer(token, api.leads.list, { query: { limit: 5 } });
      expect(leads.status).toBe(403);
      const write = await bearer(token, api.orders.create, { body: orderBody({}) });
      expect(write.status).toBe(403);
      // A token cannot see the session, its own kind, or make another token.
      expect((await bearer(token, api.auth.me)).status).toBe(403);
      expect((await bearer(token, api.apiTokens.list, { query: { limit: 5 } })).status).toBe(403);
      // With a token, the session cookie of the same request counts for nothing.
      const mixed = await bearer(
        'crm_not-a-real-token',
        api.orders.list,
        { query: { limit: 5 } },
        owner,
      );
      expect(mixed.status).toBe(401);
      expect((mixed.body as { code: string }).code).toBe('not_signed_in');

      const used = await world.app.prisma.apiToken.findUniqueOrThrow({ where: { id: item.id } });
      expect(used.lastUsedAt).not.toBeNull();
    });

    it('reveals contact details only with that scope, and audits the token', async () => {
      const order = await createOrder();
      const params = { id: order.customer.id };
      const plain = await issue(['customers']);
      expect((await bearer(plain.token, api.customers.reveal, { params })).status).toBe(403);
      const masked = await bearer(plain.token, api.customers.get, { params });
      expect(JSON.stringify(masked.body)).not.toContain('jane@example.com');

      const revealing = await issue(['customers', 'contact_details']);
      const shown = await bearer(revealing.token, api.customers.reveal, { params });
      expect(shown.body).toMatchObject({ email: 'jane@example.com' });
      const entry = await world.app.prisma.auditLog.findFirstOrThrow({
        where: { action: 'customer.revealed', entityId: params.id },
        orderBy: { at: 'desc' },
      });
      expect(entry.diff).toMatchObject({ apiTokenId: revealing.item.id });
    });

    it('stops when revoked or expired, and only its owner manages it', async () => {
      const { token, item } = await issue(['orders']);
      expect(
        (
          await dataEntry.fails(api.apiTokens.create, {
            body: { name: 'Mine', scopes: ['orders'], lifetimeDays: 30 },
          })
        ).code,
      ).toBe('forbidden');
      const everyone = await owner.ok(api.apiTokens.list, { query: { limit: 50, owner: 'all' } });
      expect(everyone.items.map((entry) => entry.id)).toContain(item.id);

      const revoked = await owner.ok(
        api.apiTokens.revoke,
        { params: { id: item.id } },
        { version: item.version },
      );
      expect(revoked).toMatchObject({ state: 'revoked', revokedBy: { id: expect.any(String) } });
      const again = await owner.ok(
        api.apiTokens.revoke,
        { params: { id: item.id } },
        { version: revoked.version },
      );
      expect(again.revokedAt).toBe(revoked.revokedAt);
      expect((await bearer(token, api.orders.list, { query: { limit: 5 } })).status).toBe(401);
      const listed = await owner.ok(api.apiTokens.list, { query: { limit: 50, state: 'revoked' } });
      expect(listed.items.map((entry) => entry.id)).toContain(item.id);

      const ending = await issue(['orders']);
      await world.app.prisma.apiToken.update({
        where: { id: ending.item.id },
        data: { expiresAt: new Date(Date.now() - 1000), createdAt: new Date(Date.now() - 60_000) },
      });
      expect((await bearer(ending.token, api.orders.list, { query: { limit: 5 } })).status).toBe(
        401,
      );

      const live = await issue(['orders']);
      const stale = await owner.fails(
        api.apiTokens.revoke,
        { params: { id: live.item.id } },
        { version: live.item.version + 5 },
      );
      expect(stale.code).toBe('version_conflict');
      // A revoked token answers the same whatever version the caller read.
      const unchanged = await owner.ok(
        api.apiTokens.revoke,
        { params: { id: item.id } },
        { version: item.version },
      );
      expect(unchanged.state).toBe('revoked');

      const invalid = await owner.fails(api.apiTokens.create, {
        body: { name: 'Forever', scopes: ['orders'], lifetimeDays: 1000 as 30 },
      });
      expect(invalid.code).toBe('validation_failed');
      const created = await world.app.prisma.auditLog.count({
        where: { action: { in: ['api_token.created', 'api_token.revoked'] }, entityId: item.id },
      });
      expect(created).toBe(2);
    });
    it('is revoked when its owner is reset or deactivated, and pauses without the permission', async () => {
      const { user } = await owner.ok(api.users.create, {
        body: {
          email: `token.owner.${provider}@example.com`,
          displayName: 'Token Owner',
          roles: ['super_admin'],
        },
      });
      await world.app.prisma.user.update({
        where: { id: user.id },
        data: { mustChangePassword: false },
      });
      const versionOf = async () =>
        (await world.app.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).version;
      const mint = async (name: string) => {
        const token = `crm_${name}-${provider}`.padEnd(47, 'x');
        await world.app.prisma.apiToken.create({
          data: {
            userId: user.id,
            name,
            tokenHash: sha256(token),
            hint: 'crm_…xxxx',
            scopes: ['orders'],
            expiresAt: new Date(Date.now() + 86_400_000),
            createdById: user.id,
          },
        });
        return token;
      };
      const status = async (token: string) =>
        (await bearer(token, api.orders.list, { query: { limit: 1 } })).status;

      const first = await mint('reset');
      expect(await status(first)).toBe(200);
      await owner.ok(
        api.users.update,
        { params: { id: user.id }, body: { roles: ['auditor'] } },
        { version: await versionOf() },
      );
      expect(await status(first)).toBe(401);
      await owner.ok(
        api.users.update,
        { params: { id: user.id }, body: { roles: ['super_admin'] } },
        { version: await versionOf() },
      );
      expect(await status(first)).toBe(200);

      await owner.ok(api.users.resetAccess, { params: { id: user.id } });
      await world.app.prisma.user.update({
        where: { id: user.id },
        data: { mustChangePassword: false },
      });
      expect(await status(first)).toBe(401);
      const reset = await world.app.prisma.apiToken.findFirstOrThrow({
        where: { userId: user.id, name: 'reset' },
      });
      expect(reset.revokedAt).not.toBeNull();

      const second = await mint('deactivated');
      expect(await status(second)).toBe(200);
      await owner.ok(
        api.users.update,
        { params: { id: user.id }, body: { active: false } },
        { version: await versionOf() },
      );
      await owner.ok(
        api.users.update,
        { params: { id: user.id }, body: { active: true } },
        { version: await versionOf() },
      );
      expect(await status(second)).toBe(401);
      const owned = await world.app.prisma.apiToken.findMany({ where: { userId: user.id } });
      const reasons = await world.app.prisma.auditLog.findMany({
        where: { action: 'api_token.revoked', entityId: { in: owned.map((token) => token.id) } },
      });
      expect(reasons.map((entry) => (entry.diff as { reason: string }).reason).sort()).toEqual([
        'access_reset',
        'deactivated',
      ]);
    });

    it('cannot search people by phone number or email', async () => {
      const { token } = await issue(['customers', 'leads', 'contact_details']);
      expect(
        (await bearer(token, api.customers.list, { query: { limit: 5, phone: '604 555 0123' } }))
          .status,
      ).toBe(400);
      expect(
        (await bearer(token, api.leads.list, { query: { limit: 5, q: '6045550123' } })).status,
      ).toBe(400);
      expect((await bearer(token, api.leads.list, { query: { limit: 5, q: 'jane' } })).status).toBe(
        200,
      );
      const { token: orderToken } = await issue(['orders', 'contact_details']);
      const byPhone = await bearer(orderToken, api.orders.list, {
        query: { limit: 5, search: '6045550123' },
      });
      expect(byPhone.status).toBe(200);
      expect((byPhone.body as { items: unknown[] }).items).toEqual([]);
    });

    it('opens to tokens only GET endpoints and the reveals of contact details', () => {
      const everything = new Set<string>(PERMISSIONS);
      const open = allEndpoints
        .filter((endpoint) => endpoint.access !== 'public' && apiTokenMayCall(endpoint, everything))
        .filter((endpoint) => endpoint.method !== 'GET')
        .map((endpoint) => `${endpoint.method} ${endpoint.path}`);
      expect(open.sort()).toEqual(['POST /customers/:id/reveal', 'POST /leads/:id/reveal']);
    });
  });

  describe('ad spend', () => {
    const suffix = provider === 'mysql' ? 'M' : 'P';
    const month = today.slice(0, 7);
    const range = { from: month, to: month };
    let adSourceId: string;
    let adSourceName: string;

    beforeAll(async () => {
      const source = await owner.ok(api.reference.createSource, {
        body: { code: `ADS_${suffix}`, name: `Ads Test ${suffix}` },
      });
      adSourceId = source.id;
      adSourceName = source.name;
    });

    it('records one amount per source and month, and audits changes', async () => {
      const created = await owner.ok(api.adSpend.create, {
        body: { sourceId: adSourceId, month, amountCents: 100000, note: 'Lead ads' },
      });
      expect(created).toMatchObject({ amountCents: 100000, month, currency: 'CAD' });
      const again = await owner.fails(api.adSpend.create, {
        body: { sourceId: adSourceId, month, amountCents: 5 },
      });
      expect(again.code).toBe('already_exists');
      const unknown = await owner.fails(api.adSpend.create, {
        body: { sourceId: missingId, month, amountCents: 5 },
      });
      expect(unknown.code).toBe('invalid_reference');
      const negative = await owner.fails(api.adSpend.create, {
        body: { sourceId: adSourceId, month, amountCents: -1 },
      });
      expect(negative.code).toBe('validation_failed');
      expect((await dataEntry.fails(api.adSpend.list, { query: range })).code).toBe('forbidden');
      expect(
        (
          await auditor.fails(api.adSpend.create, {
            body: { sourceId: adSourceId, month, amountCents: 1 },
          })
        ).code,
      ).toBe('forbidden');
      expect((await auditor.ok(api.adSpend.list, { query: range })).items).toContainEqual(
        expect.objectContaining({ id: created.id }),
      );

      const change = { params: { id: created.id }, body: { amountCents: 150000 } };
      const changed = await finance.ok(api.adSpend.update, change, { version: created.version });
      expect(changed.amountCents).toBe(150000);
      expect(
        (await owner.fails(api.adSpend.update, change, { version: created.version })).code,
      ).toBe('version_conflict');
      const entry = await world.app.prisma.auditLog.findFirstOrThrow({
        where: { action: 'ad_spend.changed', entityId: created.id },
      });
      expect(entry.diff).toEqual({ amountCents: { from: 100000, to: 150000 } });
      const empty = await owner.fails(
        api.adSpend.update,
        { params: { id: created.id }, body: {} },
        { version: changed.version },
      );
      expect(empty.code).toBe('validation_failed');
      await expect(world.app.prisma.adSpend.deleteMany({})).rejects.toThrow(/ad_spend/);
    });

    it('takes a removed amount out of the list and lets the month be entered again', async () => {
      const old = '2026-01';
      const first = await owner.ok(api.adSpend.create, {
        body: { sourceId: adSourceId, month: old, amountCents: 700 },
      });
      await owner.ok(
        api.adSpend.update,
        { params: { id: first.id }, body: { removed: true } },
        { version: first.version },
      );
      const listed = await owner.ok(api.adSpend.list, { query: { from: old, to: old } });
      expect(listed.items.map((item) => item.id)).not.toContain(first.id);
      const again = await owner.ok(api.adSpend.create, {
        body: { sourceId: adSourceId, month: old, amountCents: 900 },
      });
      expect(again.id).not.toBe(first.id);
      expect(
        await world.app.prisma.auditLog.count({
          where: { action: 'ad_spend.removed', entityId: first.id },
        }),
      ).toBe(1);
    });

    it('previews a file, refuses it while a row has a problem, and applies it once', async () => {
      const next = addDays(`${month}-28`, 7).slice(0, 7);
      const csv = [
        'Reporting month,Channel,Amount spent',
        `${month},ADS_${suffix},"1,500.00"`,
        `${next},${adSourceName.toLowerCase()},$250.5`,
        `${next},Nowhere,10`,
        `${next},ADS_${suffix},20`,
      ].join('\n');
      const preview = await owner.ok(api.adSpend.importCsv, { body: { csv, apply: false } });
      expect(preview).toMatchObject({ applied: false, created: 0, updated: 0 });
      expect(preview.rows).toMatchObject([
        { line: 2, action: 'same', amountCents: 150000 },
        { line: 3, action: 'create', amountCents: 25050, month: next },
        { line: 4, action: null, problem: expect.stringMatching(/No lead source/) },
        { line: 5, action: null, problem: expect.stringMatching(/line 3/) },
      ]);
      const refused = await owner.fails(api.adSpend.importCsv, { body: { csv, apply: true } });
      expect(refused.code).toBe('invalid_file');
      const missing = await owner.fails(api.adSpend.importCsv, {
        body: { csv: 'month,amount\n2026-11,5', apply: false },
      });
      expect(missing.detail).toMatch(/source/);

      const good = csv.split('\n').slice(0, 3).join('\n');
      const applied = await owner.ok(api.adSpend.importCsv, { body: { csv: good, apply: true } });
      expect(applied).toMatchObject({ applied: true, created: 1, updated: 0 });
      const repeat = await owner.ok(api.adSpend.importCsv, { body: { csv: good, apply: true } });
      expect(repeat).toMatchObject({ applied: true, created: 0, updated: 0 });
      const listed = await owner.ok(api.adSpend.list, { query: { from: month, to: next } });
      expect(
        listed.items
          .filter((item) => item.source.id === adSourceId)
          .map((item) => item.amountCents),
      ).toEqual([25050, 150000]);

      // A changed amount in a later file updates the stored one, and is audited.
      const changedFile = ['month,source,amount', `${next},ADS_${suffix},300`].join('\n');
      const changed = await owner.ok(api.adSpend.importCsv, {
        body: { csv: changedFile, apply: true },
      });
      expect(changed).toMatchObject({ applied: true, created: 0, updated: 1 });
      expect(changed.rows[0]).toMatchObject({
        action: 'update',
        previousCents: 25050,
        amountCents: 30000,
      });
      const later = listed.items.find(
        (item) => item.month === next && item.source.id === adSourceId,
      );
      const entry = await world.app.prisma.auditLog.findFirstOrThrow({
        where: { action: 'ad_spend.changed', entityId: later?.id ?? '' },
      });
      expect(entry.diff).toEqual({ amountCents: { from: 25050, to: 30000 }, imported: true });
    });

    it('divides spend by the sales and installs of the same month', async () => {
      const sold = await createOrder({ sourceId: adSourceId });
      await createOrder({ sourceId: adSourceId });
      await install({ sourceId: adSourceId });
      await move(sold.id, 'scheduled', { installDate: addDays(today, 2) });
      const report = await owner.ok(api.adSpend.performance, { query: range });
      const row = report.rows.find((item) => item.source.id === adSourceId);
      expect(row).toMatchObject({
        month,
        spendCents: 150000,
        sales: 3,
        installs: 1,
        costPerSaleCents: 50000,
        costPerInstallCents: 150000,
      });
      expect(report.total.spendCents).toBeGreaterThanOrEqual(150000);

      // Spend is the whole company's: someone who sees only some orders gets no report.
      const agentLogin = await world.as('agent', { agentId });
      expect((await agentLogin.fails(api.adSpend.performance, { query: range })).code).toBe(
        'forbidden',
      );
      const narrowed = await world.as('admin', { access: { orderScope: 'assigned' } });
      expect((await narrowed.fails(api.adSpend.performance, { query: range })).code).toBe(
        'forbidden',
      );
      const csv = await owner.raw(toHttpRequest(api.adSpend.performanceCsv, { query: range }));
      expect(csv.status).toBe(200);
      expect(csv.body).toContain(`${month},${adSourceName},1500.00,3,1,500.00,1500.00`);
      // A source name a spreadsheet would run as a formula is written as text.
      const formula = await owner.ok(api.reference.createSource, {
        body: { code: `FORMULA_${suffix}`, name: `=SUM(1) ${suffix}` },
      });
      await owner.ok(api.adSpend.create, {
        body: { sourceId: formula.id, month, amountCents: 100 },
      });
      const escaped = await owner.raw(toHttpRequest(api.adSpend.performanceCsv, { query: range }));
      expect(escaped.body).toContain(`'=SUM(1) ${suffix}`);
      expect(
        await world.app.prisma.auditLog.count({ where: { action: 'ad_spend.report_exported' } }),
      ).toBeGreaterThan(0);
    });

    it('suggests a multiplier when the team reaches a rule, and applies it only when confirmed', async () => {
      const { items } = await owner.ok(api.policies.list);
      const current = items.find((item) => item.effectiveFrom <= today) ?? items[0];
      if (!current) throw new Error('No policy');
      await owner.ok(api.policies.create, {
        body: {
          effectiveFrom: today,
          reason: 'Suggest a bonus at one install',
          config: {
            ...current.config,
            commission: {
              ...current.config.commission,
              multiplierSuggestions: [
                { fromInstalls: 1, basisPoints: 15000, sourceCode: `ADS_${suffix}` },
                { fromInstalls: 1, basisPoints: 20000, sourceCode: 'NO_SUCH_SOURCE' },
              ],
            },
          },
        },
      });
      const bonusAgent = await owner.ok(api.reference.createAgent, {
        body: { code: `BONUS${suffix}`, displayName: `Bonus ${suffix}` },
      });
      const shown = await owner.ok(api.multiplierSuggestions.list, { params: { month } });
      expect(shown.installCount).toBeGreaterThan(0);
      expect(shown.unknownSources).toEqual(['NO_SUCH_SOURCE']);
      const offer = shown.items.find((item) => item.source?.id === adSourceId);
      expect(offer).toMatchObject({ fromInstalls: 1, basisPoints: 15000 });
      expect(offer?.agents.map((agent) => agent.id)).toContain(bonusAgent.id);
      expect(
        await world.app.prisma.agentMultiplier.count({ where: { agentId: bonusAgent.id } }),
      ).toBe(0);

      const body = {
        fromInstalls: 1,
        basisPoints: 15000,
        sourceId: adSourceId,
        agentIds: [bonusAgent.id],
      };
      const stale = await owner.fails(api.multiplierSuggestions.apply, {
        params: { month },
        body: { ...body, basisPoints: 30000 },
      });
      expect(stale.code).toBe('suggestion_changed');
      expect(
        (await finance.fails(api.multiplierSuggestions.apply, { params: { month }, body })).code,
      ).toBe('forbidden');
      expect(await owner.ok(api.multiplierSuggestions.apply, { params: { month }, body })).toEqual({
        created: 1,
      });
      // Sent again, for example after a lost answer: nothing more is made.
      expect(await owner.ok(api.multiplierSuggestions.apply, { params: { month }, body })).toEqual({
        created: 0,
      });
      const made = await world.app.prisma.agentMultiplier.findMany({
        where: { agentId: bonusAgent.id, deletedAt: null },
      });
      expect(made).toHaveLength(1);
      const entry = await world.app.prisma.auditLog.findFirstOrThrow({
        where: { action: 'commission.multiplier_created', entityId: made[0]?.id ?? '' },
      });
      expect(entry.diff).toMatchObject({ suggestedAt: 1, policyVersion: expect.any(Number) });
      const multipliers = await owner.ok(api.commission.multipliers, { query: { month } });
      expect(multipliers.items).toContainEqual(
        expect.objectContaining({ basisPoints: 15000, note: 'Suggested at 1 team installs' }),
      );
    });
  });

  describe('commission statements', () => {
    const month = today.slice(0, 7);
    const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const compact = (account: string) => account.replaceAll('-', '');
    const uploadStatement = (content: Buffer, sender = 'Inspire', name = 'statement.xlsx') =>
      owner.sendFile(
        `/reconciliation/imports?month=${month}&sender=${sender}`,
        content,
        name,
        XLSX,
      ) as Promise<{ status: number; body: ResponseOf<typeof api.reconciliation.upload> }>;
    const workbook = async (rows: (string | number | null)[][]) => {
      const book = new ExcelJS.Workbook();
      const sheet = book.addWorksheet('Statement');
      for (const row of rows) sheet.addRow(row);
      return Buffer.from(await book.xlsx.writeBuffer());
    };
    /** Every item of a list, read a page of 2 at a time. */
    const allOf = async <T>(
      read: (query: { limit: number; cursor?: string }) => Promise<{
        items: T[];
        nextCursor: string | null;
      }>,
    ): Promise<T[]> => {
      const items: T[] = [];
      let cursor: string | undefined;
      do {
        const page = await read({ limit: 2, ...(cursor && { cursor }) });
        items.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return items;
    };
    const planOf = async (id: string) => ({
      changes: await allOf((query) =>
        owner.ok(api.reconciliation.planChanges, { params: { id }, query }),
      ),
      reviews: await allOf((query) =>
        owner.ok(api.reconciliation.planReviews, { params: { id }, query }),
      ),
      missing: await allOf((query) =>
        owner.ok(api.reconciliation.planMissing, { params: { id }, query }),
      ),
    });

    it('maps, matches, previews and applies a statement once', async () => {
      const accounts = Array.from({ length: 6 }, nextAccount);
      const phone = provider === 'mysql' ? '604-555-0178' : '604-555-0177';
      const paid = await install({ accountNumber: accounts[0] });
      const byPhone = await install({
        accountNumber: accounts[1],
        customer: {
          type: 'person',
          firstName: 'Pat',
          lastName: 'Phone',
          phone,
          email: 'pat@example.com',
        },
      });
      const clawback = await install({ accountNumber: accounts[2] });
      const zero = await install({ accountNumber: accounts[3] });
      const booked = await createOrder({ accountNumber: accounts[4] });
      const absent = await install();
      const listedWithoutAmount = await install({ accountNumber: accounts[5] });
      const otherProvider = await install();
      await world.app.prisma.order.update({
        where: { id: otherProvider.id },
        data: { provider: 'other-provider' },
      });
      const file = await workbook([
        ['Inspire commission statement'],
        [],
        ['Account', 'Customer', 'Phone', 'Product', 'Commission', 'Memo'],
        // A number cell, as Excel keeps an account typed without dashes: the leading 0 is lost.
        [Number(compact(accounts[0] ?? '')), 'Jane Example', null, '1.5GIG', 120.5, null],
        [null, 'Pat Phone', `(${phone.slice(0, 3)}) ${phone.slice(4)}`, '1.5GIG', '$80.00', null],
        [accounts[2] ?? '', 'Jane Example', null, '1.5GIG', '(25.00)', 'Chargeback'],
        [accounts[3] ?? '', 'Jane Example', null, '1.5GIG', 0, 'Cancelled by customer'],
        [accounts[4] ?? '', 'Jane Example', null, '1.5GIG', 60, null],
        ['099-9999-9999', 'Nobody Known', null, '1.5GIG', 50, null],
        [accounts[5] ?? '', 'Jane Example', null, '1.5GIG', 'n/a', 'Pending'],
        // A totals line is not a payment.
        ['Total', null, null, null, 285.5, null],
      ]);

      const uploaded = await uploadStatement(file);
      expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(201);
      const statement = uploaded.body;
      expect(statement).toMatchObject({
        sender: 'inspire',
        month,
        status: 'mapping',
        headerRow: 2,
        header: ['Account', 'Customer', 'Phone', 'Product', 'Commission', 'Memo'],
        mapping: null,
        plan: null,
        suggestedMapping: { account: 0, name: 1, phone: 2, product: 3, amount: 4, memo: 5 },
      });
      expect(statement.preview).toHaveLength(8);
      const duplicate = await uploadStatement(file);
      expect(duplicate.status).toBe(409);
      const refused = await dataEntry.sendFile(
        `/reconciliation/imports?month=${month}&sender=inspire`,
        file,
        'statement.xlsx',
        XLSX,
      );
      expect(refused.status).toBe(403);
      const notMapped = await owner.fails(api.reconciliation.rows, {
        params: { id: statement.id },
      });
      expect(notMapped.code).toBe('statement_not_mapped');

      const mapping = { account: 0, name: 1, phone: 2, product: 3, amount: 4, memo: 5 };
      const noKey = await owner.fails(
        api.reconciliation.setMapping,
        { params: { id: statement.id }, body: { headerRow: 2, mapping: { amount: 4 } } },
        { version: statement.version },
      );
      expect(noKey.code).toBe('validation_failed');
      const mapped = await owner.ok(
        api.reconciliation.setMapping,
        { params: { id: statement.id }, body: { headerRow: 2, mapping } },
        { version: statement.version },
      );
      expect(mapped.status).toBe('previewed');
      expect(mapped.counts).toEqual({ rows: 8, green: 4, amber: 1, red: 1, ignored: 2 });
      const plan = await planOf(statement.id);
      expect(mapped.plan).toMatchObject({
        paid: 2,
        clawedBack: 0,
        reviews: 3,
        missing: plan.missing.length,
        markMissing: plan.missing.filter((item) => item.willMarkMissing).length,
        zeroLines: 1,
      });
      // Pages are in order id order and never repeat an order.
      const reviewIds = plan.reviews.map((item) => item.order.id);
      expect(reviewIds).toEqual([...reviewIds].sort());
      expect(new Set(plan.missing.map((item) => item.order.id)).size).toBe(plan.missing.length);
      const changeFor = (id: string) => plan.changes.find((item) => item.order.id === id);
      const reviewFor = (id: string) => plan.reviews.find((item) => item.order.id === id);
      expect(changeFor(paid.id)).toMatchObject({ to: 'paid', netCents: 12050 });
      expect(changeFor(byPhone.id)).toMatchObject({ to: 'paid', netCents: 8000 });
      expect(reviewFor(clawback.id)).toMatchObject({ reason: 'never_paid', netCents: -2500 });
      expect(reviewFor(zero.id)).toMatchObject({ reason: 'cancelled_by_provider', netCents: 0 });
      expect(reviewFor(booked.id)).toMatchObject({ reason: 'not_installed' });
      expect(plan.missing).toContainEqual(
        expect.objectContaining({
          order: expect.objectContaining({ id: absent.id }),
          willMarkMissing: true,
        }),
      );
      const missingIds = plan.missing.map((item) => item.order.id);
      // Listed without an amount is still listed; another provider's order is not this statement's.
      expect(missingIds).not.toContain(listedWithoutAmount.id);
      expect(missingIds).not.toContain(otherProvider.id);

      const red = await owner.ok(api.reconciliation.rows, {
        params: { id: statement.id },
        query: { highlight: 'red' },
      });
      expect(red.items).toHaveLength(1);
      const unknownRow = red.items[0];
      if (!unknownRow) throw new Error('No unmatched row');
      expect(unknownRow).toMatchObject({
        rowNumber: 9,
        match: 'none',
        amountCents: 5000,
        order: null,
      });
      const badOrder = await owner.fails(
        api.reconciliation.matchRow,
        { params: { id: statement.id, rowId: unknownRow.id }, body: { orderId: missingId } },
        { version: unknownRow.version },
      );
      expect(badOrder.code).toBe('invalid_reference');
      const manual = await owner.ok(
        api.reconciliation.matchRow,
        { params: { id: statement.id, rowId: unknownRow.id }, body: { orderId: absent.id } },
        { version: unknownRow.version },
      );
      expect(manual).toMatchObject({
        match: 'manual',
        highlight: 'amber',
        order: { id: absent.id },
      });
      const stale = await owner.fails(
        api.reconciliation.matchRow,
        { params: { id: statement.id, rowId: unknownRow.id }, body: { orderId: null } },
        { version: unknownRow.version },
      );
      expect(stale.code).toBe('version_conflict');

      // A manual match moves the statement's version; mapping again keeps the row matched by hand.
      const current = await owner.ok(api.reconciliation.get, { params: { id: statement.id } });
      expect(current.version).toBe(mapped.version + 1);
      const remapped = await owner.ok(
        api.reconciliation.setMapping,
        { params: { id: statement.id }, body: { headerRow: 2, mapping } },
        { version: current.version },
      );
      const replanned = await planOf(statement.id);
      expect(replanned.changes.map((item) => item.order.id)).toContain(absent.id);
      expect(replanned.missing.map((item) => item.order.id)).not.toContain(absent.id);

      expect((await finance.fails(api.reconciliation.list)).code).toBe('forbidden');
      expect(
        (
          await finance.fails(
            api.reconciliation.apply,
            { params: { id: statement.id } },
            { version: remapped.version },
          )
        ).code,
      ).toBe('forbidden');
      // A manual match after the preview moves the version, so an older confirmation is refused.
      const stalePreview = await owner.fails(
        api.reconciliation.apply,
        { params: { id: statement.id } },
        { version: mapped.version },
      );
      expect(stalePreview.code).toBe('version_conflict');
      const applied = await owner.ok(
        api.reconciliation.apply,
        { params: { id: statement.id } },
        { version: remapped.version },
      );
      expect(applied.status).toBe('applied');
      expect(applied.appliedAt).not.toBeNull();
      const { prisma } = world.app;
      const status = async (id: string) =>
        (await prisma.order.findUniqueOrThrow({ where: { id } })).commissionStatus;
      expect(await status(paid.id)).toBe('paid');
      expect(await status(byPhone.id)).toBe('paid');
      expect(await status(absent.id)).toBe('paid');
      expect(await status(clawback.id)).toBe('expected');
      expect(await status(zero.id)).toBe('expected');
      expect(await status(booked.id)).toBe('not_due');
      const event = await prisma.payoutEvent.findFirstOrThrow({
        where: { orderId: paid.id, toStatus: 'paid' },
      });
      expect(event).toMatchObject({
        origin: 'import',
        amountCents: 12050n,
        payPeriod: month,
        reference: `reconciliation:${statement.id}`,
      });

      // A retry answers with the first result and changes nothing.
      const again = await owner.ok(
        api.reconciliation.apply,
        { params: { id: statement.id } },
        { version: remapped.version },
      );
      expect(again).toEqual(applied);
      const result = await planOf(statement.id);
      expect(result.changes.map((item) => item.order.id)).toEqual(
        expect.arrayContaining([paid.id, byPhone.id, absent.id]),
      );
      const reference = `reconciliation:${statement.id}`;
      expect(await prisma.payoutEvent.count({ where: { reference, toStatus: 'paid' } })).toBe(3);
      // Every other order installed in the month and still expected became missing, once.
      const missing = await prisma.payoutEvent.findMany({
        where: { reference, toStatus: 'missing' },
        select: { orderId: true },
      });
      expect(missing.length).toBe(new Set(missing.map((event) => event.orderId)).size);
      expect(missing.map((event) => event.orderId)).not.toContain(absent.id);
      const locked = await owner.fails(
        api.reconciliation.setMapping,
        { params: { id: statement.id }, body: { headerRow: 2, mapping } },
        { version: applied.version },
      );
      expect(locked.code).toBe('statement_applied');
      expect(
        await prisma.auditLog.count({
          where: { action: 'statement.applied', entityId: statement.id },
        }),
      ).toBe(1);

      const report = await owner.raw({
        method: 'GET',
        url: `/reconciliation/imports/${statement.id}/missing.xlsx`,
      });
      expect(report.status).toBe(200);
      const read = new ExcelJS.Workbook();
      await read.xlsx.load(report.body as unknown as ArrayBuffer);
      expect(read.worksheets.map((sheet) => sheet.name)).toEqual([
        'Missing sales',
        '$0 lines',
        'Review',
      ]);
      expect(read.getWorksheet('$0 lines')?.getRow(2).getCell(4).value).toBe(
        'Cancelled by customer',
      );

      // The next file from the same sender offers the saved mapping; a second apply for the same
      // month changes nothing already done.
      const next = await uploadStatement(
        await workbook([
          ['Account', 'Customer', 'Phone', 'Product', 'Commission', 'Memo'],
          [accounts[0] ?? '', 'Jane Example', null, '1.5GIG', 120.5, null],
        ]),
        'INSPIRE',
      );
      expect(next.status).toBe(201);
      expect(next.body.suggestedMapping).toEqual(mapping);
      const nextMapped = await owner.ok(
        api.reconciliation.setMapping,
        { params: { id: next.body.id }, body: { headerRow: 0, mapping } },
        { version: next.body.version },
      );
      expect(nextMapped.plan?.paid).toBe(0);
      const nextPlan = await planOf(next.body.id);
      expect(nextPlan.changes.map((item) => item.order.id)).not.toContain(paid.id);
      const listed = await owner.ok(api.reconciliation.list, { query: { month } });
      expect(listed.items.map((item) => item.id)).toEqual(
        expect.arrayContaining([statement.id, next.body.id]),
      );
      await expect(prisma.reconciliationRow.deleteMany({})).rejects.toThrow(/reconciliation_rows/);
    });

    it('reads order numbers Excel saved as numbers and lists the providers', async () => {
      const orderNumber = `000${provider === 'mysql' ? '2' : '1'}${String(Date.now()).slice(-9)}`;
      const order = await install({ orderNumber });
      const uploaded = await uploadStatement(
        await workbook([
          ['Order', 'Amount'],
          // Excel keeps the 13-digit order number as a number and drops its leading zeros.
          [Number(orderNumber), 75],
          ['Grand total', 75],
        ]),
        'numbers',
      );
      expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(201);
      const mapped = await owner.ok(
        api.reconciliation.setMapping,
        {
          params: { id: uploaded.body.id },
          body: { headerRow: 0, mapping: { orderNumber: 0, amount: 1 } },
        },
        { version: uploaded.body.version },
      );
      expect(mapped.counts).toEqual({ rows: 2, green: 1, amber: 0, red: 0, ignored: 1 });
      const rows = await owner.ok(api.reconciliation.rows, { params: { id: uploaded.body.id } });
      expect(rows.items[0]).toMatchObject({ match: 'order_number', order: { id: order.id } });
      expect(rows.items[1]).toMatchObject({ highlight: 'ignored', amountCents: null });

      const providers = await owner.ok(api.reconciliation.providers);
      expect(providers.items).toContain('rogers');
      expect(providers.items).toEqual([...providers.items].sort());
      expect((await dataEntry.fails(api.reconciliation.providers)).code).toBe('forbidden');
    });

    it('refuses files it cannot read', async () => {
      const text = await uploadStatement(Buffer.from([0xff, 0xfe, 0x00, 0x01]), 'inspire', 'x.csv');
      expect(text.status).toBe(422);
      const empty = await uploadStatement(Buffer.from('\n\n'), 'inspire', 'empty.csv');
      expect(empty.status).toBe(422);
      const csv = await uploadStatement(
        Buffer.from('Account,Amount,Memo\n099-0000-0001,"1,200.00",\n'),
        'csv-sender',
        'statement.csv',
      );
      expect(csv.status).toBe(201);
      expect(csv.body.suggestedMapping).toMatchObject({ account: 0, amount: 1, memo: 2 });
    });
  });

  describe('notifications', () => {
    const suffix = provider === 'mysql' ? 'M' : 'P';
    const emailOf = async (client: Client) => (await client.ok(api.auth.me)).user.email;
    const mailTo = (address: string) => world.mail.filter((email) => email.to.includes(address));
    const newAgent = async (code: string) =>
      (
        await owner.ok(api.reference.createAgent, {
          body: { code: `${code}${suffix}`, displayName: `Notify ${code}` },
        })
      ).id;

    it('offers each user the emails that can reach them and keeps their choices', async () => {
      const agentLogin = await world.as('agent', { agentId: await newAgent('NOTEA') });
      const offered = await agentLogin.ok(api.notifications.get);
      expect(offered.emailConfigured).toBe(true);
      expect(offered.items).toEqual([
        { kind: 'install_digest', email: true },
        { kind: 'status_changed', email: true },
        { kind: 'payout_paid', email: true },
      ]);
      const saved = await agentLogin.ok(api.notifications.save, {
        body: { items: [{ kind: 'status_changed', email: false }] },
      });
      expect(saved.items).toContainEqual({ kind: 'status_changed', email: false });
      const refused = await agentLogin.fails(api.notifications.save, {
        body: { items: [{ kind: 'lead_created', email: false }] },
      });
      expect(refused.issues?.[0]?.path).toBe('items.0.kind');
      const me = await agentLogin.ok(api.auth.me);
      const entry = await world.app.prisma.auditLog.findFirstOrThrow({
        where: { action: 'notifications.changed', entityId: me.user.id },
      });
      expect(entry.diff).toEqual({ status_changed: { from: true, to: false } });

      const kinds = (await owner.ok(api.notifications.get)).items.map((item) => item.kind);
      expect(kinds).toContain('lead_created');
      // Someone who sees every order is told of status changes only as an assigned employee.
      expect(kinds).not.toContain('status_changed');
    });

    it("emails an order's agent when someone else changes its status", async () => {
      const notifiedAgent = await newAgent('NOTEB');
      const agentLogin = await world.as('agent', { agentId: notifiedAgent });
      const address = await emailOf(agentLogin);
      const { id } = await createOrder({ agentId: notifiedAgent });
      await move(id, 'scheduled', { installDate: addDays(today, 2) });
      await world.runJobs();
      const [email, ...more] = mailTo(address);
      expect(more).toEqual([]);
      expect(email?.subject).toMatch(/^Order status changed to /);
      expect(email?.text).toContain(`/orders/${id}`);
      // No customer details: only what happened and a link.
      expect(email?.text).not.toMatch(/Jane|Example|604|Main St|T2T/);

      await agentLogin.ok(api.notifications.save, {
        body: { items: [{ kind: 'status_changed', email: false }] },
      });
      await move(id, 'cancelled', { reason: 'Customer changed their mind' });
      await world.runJobs();
      expect(mailTo(address)).toHaveLength(1);
    });

    it('sends the install-tomorrow digest to those who can see the orders', async () => {
      const busyAgent = await newAgent('NOTEC');
      const idleAgent = await newAgent('NOTED');
      const [busy, idle] = await Promise.all([
        world.as('agent', { agentId: busyAgent }),
        world.as('agent', { agentId: idleAgent }),
      ]);
      const [busyAddress, idleAddress] = await Promise.all([emailOf(busy), emailOf(idle)]);
      const { id } = await createOrder({ agentId: busyAgent });
      await move(id, 'scheduled', { installDate: addDays(today, 1) });
      await world.app.nest.get(Notifier).queueInstallDigests();
      await world.runJobs();
      const digest = mailTo(busyAddress).find((email) => /tomorrow/.test(email.subject));
      expect(digest?.subject).toMatch(/^1 install tomorrow, /);
      expect(digest?.text).toContain(`Agent NOTEC${suffix}`);
      expect(digest?.text).toContain('/installs?range=tomorrow');
      expect(digest?.text).not.toMatch(/Jane|Example|604|Main St/);
      expect(mailTo(idleAddress).filter((email) => /tomorrow/.test(email.subject))).toEqual([]);
    });

    it('emails the assigned employee one copy each, and nobody for a bulk change', async () => {
      const salesAgent = await newAgent('NOTEE');
      const agentLogin = await world.as('agent', { agentId: salesAgent });
      const agentAddress = await emailOf(agentLogin);
      const employee = await world.createUser('employee', { access: { orderScope: 'assigned' } });
      const outsider = await world.createUser('employee', { access: { orderScope: 'assigned' } });
      const { id } = await createOrder({ agentId: salesAgent, assignedEmployeeId: employee.id });
      await move(id, 'scheduled', { installDate: addDays(today, 3) });
      await world.runJobs();
      const toEmployee = mailTo(employee.email);
      expect(toEmployee).toHaveLength(1);
      // One email per person: nobody sees another user's address.
      expect(toEmployee[0]?.to).toEqual([employee.email]);
      expect(mailTo(agentAddress)).toHaveLength(1);
      expect(mailTo(outsider.email)).toEqual([]);

      const { items } = await owner.ok(api.orderStatuses.list);
      const cancelled = items.find((status) => status.stage === 'cancelled' && status.isDefault);
      const bulk = await owner.ok(api.orders.bulk, {
        body: {
          orderIds: [id],
          change: { kind: 'status', toStatusId: cancelled?.id ?? '', reason: 'Bulk test' },
        },
      });
      expect(bulk.succeeded).toBe(1);
      await world.runJobs();
      expect(mailTo(employee.email)).toHaveLength(1);
      expect(mailTo(agentAddress)).toHaveLength(1);
    });

    it('queues the digest once per user and date, however often the job runs', async () => {
      const digestAgent = await newAgent('NOTEF');
      const login = await world.as('agent', { agentId: digestAgent });
      const me = (await login.ok(api.auth.me)).user;
      const { id } = await createOrder({ agentId: digestAgent });
      await move(id, 'scheduled', { installDate: addDays(today, 1) });
      const notifier = world.app.nest.get(Notifier);
      await notifier.queueInstallDigests();
      await notifier.queueInstallDigests();
      const queued = await world.app.prisma.outboxMessage.findMany({
        where: { topic: 'notify.install_digest' },
        select: { payload: true },
      });
      expect(
        queued.filter((row) => (row.payload as { userId?: string }).userId === me.id),
      ).toHaveLength(1);
    });

    it('fails a notice it cannot read at once, without retrying', async () => {
      const broken = await world.app.prisma.outboxMessage.create({
        data: { topic: 'notify.lead_assigned', payload: { leadId: 'not-a-uuid' } },
      });
      await world.runJobs();
      expect(
        await world.app.prisma.outboxMessage.findUniqueOrThrow({ where: { id: broken.id } }),
      ).toMatchObject({ status: 'failed', attempts: 1 });
    });

    it('tells a user when someone else assigns them a lead', async () => {
      const target = await world.createUser('admin');
      const lead = await owner.ok(api.leads.create, {
        body: {
          name: 'Assigned Caller',
          phone: `604 555 ${provider === 'mysql' ? '29' : '19'}01`,
          assignedUserId: target.id,
        },
      });
      await world.runJobs();
      const [email] = mailTo(target.email);
      expect(email?.subject).toBe('A lead was assigned to you');
      expect(email?.text).toContain(`/leads/${lead.id}`);
      expect(email?.text).not.toContain('Assigned Caller');

      const ownerAddress = await emailOf(owner);
      const before = mailTo(ownerAddress).filter((item) => /assigned to you/.test(item.subject));
      const me = await owner.ok(api.auth.me);
      await owner.ok(
        api.leads.update,
        { params: { id: lead.id }, body: { assignedUserId: me.user.id } },
        { version: lead.version },
      );
      await world.runJobs();
      expect(mailTo(ownerAddress).filter((item) => /assigned to you/.test(item.subject))).toEqual(
        before,
      );

      // Given to someone else before the email went out: the first assignee is not told.
      const first = await world.createUser('admin');
      const second = await world.createUser('admin');
      const passed = await owner.ok(api.leads.create, {
        body: {
          name: 'Passed Along',
          phone: `604 555 ${provider === 'mysql' ? '29' : '19'}02`,
          assignedUserId: first.id,
        },
      });
      await owner.ok(
        api.leads.update,
        { params: { id: passed.id }, body: { assignedUserId: second.id } },
        { version: passed.version },
      );
      await world.runJobs();
      expect(mailTo(first.email)).toEqual([]);
      expect(mailTo(second.email)).toHaveLength(1);
    });
  });

  describe('Retention', () => {
    const yearsAgo = (years: number) => new Date(Date.now() - years * 366 * 86_400_000);
    const prisma = () => world.app.prisma;

    it('links import rows committed before 0.23.0 to their order', async () => {
      const order = await createOrder();
      const batch = await prisma().import.create({
        data: {
          fileName: 'before-retention.csv',
          fileHash: 'e'.repeat(63) + (provider === 'mysql' ? '1' : '0'),
          createdById: SYSTEM_USER_ID,
        },
      });
      const unlinked = await prisma().importRow.create({
        data: {
          importId: batch.id,
          rowNumber: 1,
          status: 'committed',
          raw: { Name: 'Synthetic, Row' },
          result: { action: 'create', orderId: order.id },
          createdById: SYSTEM_USER_ID,
        },
      });

      const backfill = new ImportRowOrderBackfill(prisma());
      let read = 0;
      for (let step = await backfill.step(); step > 0; step = await backfill.step()) read += step;

      expect(read).toBeGreaterThanOrEqual(1);
      const row = await prisma().importRow.findUniqueOrThrow({ where: { id: unlinked.id } });
      expect(row.orderId).toBe(order.id);
      expect(row.updatedAt).toEqual(unlinked.updatedAt);
      expect(await backfill.step()).toBe(0);
    });

    it('lists what is past its period and purges it only when switched on and confirmed', async () => {
      const order = await createOrder({
        customer: {
          type: 'person',
          firstName: 'Olive',
          lastName: 'Oldcustomer',
          phone: '604-555-0177',
          email: 'olive@example.com',
        },
      });
      await move(order.id, 'cancelled', { reason: 'Customer changed their mind' });
      await owner.ok(api.orders.addNote, {
        params: { id: order.id },
        body: { body: 'Olive asked to call at 5' },
      });
      const lead = await owner.ok(api.leads.create, {
        body: { name: 'Lena Oldlead', phone: `604 555 ${provider === 'mysql' ? '28' : '18'}11` },
      });
      await owner.ok(api.leads.addNote, {
        params: { id: lead.id },
        body: { body: 'Lena prefers email' },
      });
      const storage = world.app.nest.get<FileStorage>(FILE_STORAGE);
      const storageKey = await storage.put(Buffer.from('%PDF-1.4 synthetic'), 'pdf');
      const file = await prisma().storedFile.create({
        data: {
          sha256: 'c'.repeat(64),
          byteSize: 18,
          mimeType: 'application/pdf',
          originalName: 'olive-agreement.pdf',
          storageKey,
          orderId: order.id,
          createdById: SYSTEM_USER_ID,
        },
      });

      // A later import that matched the order holds the customer's data too.
      const laterImport = await prisma().import.create({
        data: {
          fileName: 'later.csv',
          fileHash: 'f'.repeat(63) + (provider === 'mysql' ? '1' : '0'),
          createdById: SYSTEM_USER_ID,
        },
      });
      const laterRow = await prisma().importRow.create({
        data: {
          importId: laterImport.id,
          rowNumber: 1,
          status: 'committed',
          raw: { Name: 'Oldcustomer, Olive' },
          result: { action: 'unchanged', orderId: order.id },
          orderId: order.id,
          createdById: SYSTEM_USER_ID,
        },
      });
      // The agreement of an order still owed commission is evidence, so it is kept past its period.
      const running = await install();
      const evidenceKey = await storage.put(Buffer.from('%PDF-1.4 evidence'), 'pdf');
      const evidence = await prisma().storedFile.create({
        data: {
          sha256: 'd'.repeat(64),
          byteSize: 17,
          mimeType: 'application/pdf',
          originalName: 'evidence.pdf',
          storageKey: evidenceKey,
          orderId: running.id,
          createdById: SYSTEM_USER_ID,
          createdAt: yearsAgo(3),
        },
      });
      const loose = await prisma().storedFile.create({
        data: {
          sha256: 'e'.repeat(64),
          byteSize: 17,
          mimeType: 'application/pdf',
          originalName: 'loose.pdf',
          storageKey: await storage.put(Buffer.from('%PDF-1.4 loose'), 'pdf'),
          createdById: SYSTEM_USER_ID,
          createdAt: yearsAgo(3),
        },
      });

      // A line's plan text is typed by hand, so it may name the customer.
      await prisma().orderLine.updateMany({
        where: { orderId: order.id },
        data: { detail: 'Plan for Olive' },
      });
      const before = await owner.ok(api.retention.summary);
      // Nothing of the new records is due until it is old enough.
      expect(before.due).toMatchObject({ customers: 0, leads: 0 });
      await prisma().order.update({ where: { id: order.id }, data: { updatedAt: yearsAgo(8) } });
      await prisma().customer.update({
        where: { id: order.customer.id },
        data: { updatedAt: yearsAgo(8) },
      });
      await prisma().lead.update({ where: { id: lead.id }, data: { updatedAt: yearsAgo(3) } });
      const summary = await owner.ok(api.retention.summary);
      expect(summary).toMatchObject({ enabled: false, due: { customers: 1, leads: 1 } });
      const listed = await owner.ok(api.retention.due, { query: { kind: 'customers', limit: 10 } });
      expect(listed.items.map((item) => item.label)).toEqual(['Olive Oldcustomer']);

      expect(
        (await owner.fails(api.retention.purge, { body: { kind: 'customers', count: 1 } })).code,
      ).toBe('retention_disabled');
      const { items } = await owner.ok(api.policies.list);
      const current = items.find((item) => item.effectiveFrom <= today) ?? items[0];
      if (!current) throw new Error('No policy');
      await owner.ok(api.policies.create, {
        body: {
          effectiveFrom: today,
          reason: 'Switch on the retention purge',
          config: { ...current.config, retention: { ...RETENTION_DEFAULTS, enabled: true } },
        },
      });
      expect(
        (await owner.fails(api.retention.purge, { body: { kind: 'customers', count: 2 } })).code,
      ).toBe('purge_count_changed');
      expect(
        await owner.ok(api.retention.purge, { body: { kind: 'customers', count: 1 } }),
      ).toEqual({
        purged: 1,
      });

      const customer = await prisma().customer.findUniqueOrThrow({
        where: { id: order.customer.id },
        include: { addresses: true },
      });
      expect(customer).toMatchObject({ firstName: null, lastName: '', phone: null, email: null });
      expect(customer.purgedAt).not.toBeNull();
      expect(customer.addresses.every((a) => a.street === null && a.rawText === '')).toBe(true);
      const kept = await prisma().order.findUniqueOrThrow({
        where: { id: order.id },
        include: { notes: true, files: true, lines: true },
      });
      expect(kept).toMatchObject({ serviceStatus: 'cancelled', commissionStatus: 'void' });
      expect(kept.lines.length).toBeGreaterThan(0);
      expect(kept.lines.every((line) => line.detail === null)).toBe(true);
      expect(kept.searchText).not.toContain('olive');
      expect(kept.notes.map((note) => note.body)).toEqual(['']);
      expect(kept.files[0]).toMatchObject({ id: file.id, originalName: '' });
      await expect(storage.read(storageKey)).rejects.toThrow();
      expect((await owner.raw({ method: 'GET', url: `/files/${file.id}/download` })).status).toBe(
        404,
      );
      const audits = await prisma().auditLog.findMany({
        where: { action: 'retention.purged', entityId: order.customer.id },
      });
      expect(audits).toHaveLength(1);
      expect(JSON.stringify(audits)).not.toMatch(/olive/i);

      const shown = await owner.ok(api.customers.get, { params: { id: order.customer.id } });
      expect(shown.purgedAt).not.toBeNull();
      const edit = await owner.fails(
        api.customers.update,
        { params: { id: order.customer.id }, body: { firstName: 'Back' } },
        { version: shown.version },
      );
      expect(edit.code).toBe('already_purged');
      expect(
        (
          await owner.fails(api.orders.create, {
            body: { ...orderBody(), customer: undefined, customerId: order.customer.id },
          })
        ).code,
      ).toBe('already_purged');
      expect(
        (
          await owner.fails(api.orders.addNote, {
            params: { id: order.id },
            body: { body: 'Olive called' },
          })
        ).code,
      ).toBe('already_purged');
      expect(
        await prisma().importRow.findUniqueOrThrow({ where: { id: laterRow.id } }),
      ).toMatchObject({ raw: {}, issues: [] });

      const files = await owner.ok(api.retention.due, { query: { kind: 'agreements', limit: 50 } });
      expect(files.items.map((item) => item.id)).toEqual([loose.id]);
      await owner.ok(api.retention.purge, { body: { kind: 'agreements', count: 1 } });
      expect(
        await prisma().storedFile.findUniqueOrThrow({ where: { id: evidence.id } }),
      ).toMatchObject({
        purgedAt: null,
        originalName: 'evidence.pdf',
      });
      await expect(storage.read(evidenceKey)).resolves.toBeDefined();
      expect(
        (await prisma().storedFile.findUniqueOrThrow({ where: { id: loose.id } })).purgedAt,
      ).not.toBeNull();

      await owner.ok(api.retention.purge, { body: { kind: 'leads', count: 1 } });
      const purgedLead = await prisma().lead.findUniqueOrThrow({
        where: { id: lead.id },
        include: { notes: true },
      });
      expect(purgedLead).toMatchObject({ name: '', phone: '', searchText: '' });
      expect(purgedLead.notes.map((note) => note.body)).toEqual(['']);
      expect(
        (await owner.fails(api.leads.addNote, { params: { id: lead.id }, body: { body: 'Again' } }))
          .code,
      ).toBe('already_purged');
      expect((await owner.ok(api.retention.summary)).due).toMatchObject({ customers: 0, leads: 0 });

      // A commission statement goes on its own period: its file and the cells of its rows.
      const old = await owner.sendFile(
        `/reconciliation/imports?month=${today.slice(0, 7)}&sender=retention-check`,
        Buffer.from('Account,Customer,Amount\n099-0000-0002,Olive Oldcustomer,10.00\n'),
        'old-statement.csv',
        'text/csv',
      );
      expect(old.status).toBe(201);
      const oldStatement = old.body as ResponseOf<typeof api.reconciliation.upload>;
      const oldMapped = await owner.ok(
        api.reconciliation.setMapping,
        {
          params: { id: oldStatement.id },
          body: { headerRow: 0, mapping: { account: 0, name: 1, amount: 2 } },
        },
        { version: oldStatement.version },
      );
      expect(oldMapped.plan).not.toBeNull();
      const { fileId } = await prisma().reconciliationImport.update({
        where: { id: oldStatement.id },
        data: { createdAt: yearsAgo(3) },
      });
      await prisma().storedFile.update({
        where: { id: fileId },
        data: { createdAt: yearsAgo(3) },
      });
      const dueFiles = await owner.ok(api.retention.due, {
        query: { kind: 'agreements', limit: 50 },
      });
      expect(dueFiles.items.map((item) => item.id)).not.toContain(fileId);
      const dueStatements = await owner.ok(api.retention.due, {
        query: { kind: 'statements', limit: 50 },
      });
      expect(dueStatements.items).toEqual([
        expect.objectContaining({ id: oldStatement.id, label: 'old-statement.csv' }),
      ]);
      await owner.ok(api.retention.purge, { body: { kind: 'statements', count: 1 } });
      const purgedStatement = await owner.ok(api.reconciliation.get, {
        params: { id: oldStatement.id },
      });
      expect(purgedStatement.purgedAt).not.toBeNull();
      expect(purgedStatement.fileName).toBe('');
      // Its memos are gone, so no plan is worked out from what is left.
      expect(purgedStatement.plan).toBeNull();
      expect(
        (
          await owner.fails(api.reconciliation.planChanges, {
            params: { id: oldStatement.id },
          })
        ).code,
      ).toBe('statement_not_mapped');
      const statementRows = await prisma().reconciliationRow.findMany({
        where: { importId: oldStatement.id },
      });
      expect(statementRows.length).toBeGreaterThan(0);
      expect(statementRows.every((row) => JSON.stringify(row.cells) === '[]')).toBe(true);
      expect(
        (
          await owner.fails(
            api.reconciliation.setMapping,
            {
              params: { id: oldStatement.id },
              body: { headerRow: 0, mapping: { account: 0, amount: 2 } },
            },
            { version: purgedStatement.version },
          )
        ).code,
      ).toBe('already_purged');
      expect(
        (
          await owner.fails(
            api.reconciliation.apply,
            { params: { id: oldStatement.id } },
            { version: purgedStatement.version },
          )
        ).code,
      ).toBe('already_purged');
    });

    it('purges one person on request, never while money is unsettled', async () => {
      const running = await install({
        customer: {
          type: 'person',
          firstName: 'Rita',
          lastName: 'Running',
          phone: '604-555-0178',
          email: 'rita@example.com',
        },
      });
      const request = (kind: 'customer' | 'lead' | 'applicant', id: string, confirmName: string) =>
        owner.raw(
          toHttpRequest(api.retention.request, {
            body: { kind, id, confirmName, reason: 'Privacy request by phone, 2026-12-22' },
          }),
        );
      const blocked = await owner.fails(api.retention.request, {
        body: {
          kind: 'customer',
          id: running.customer.id,
          confirmName: 'Rita Running',
          reason: 'Asked',
        },
      });
      expect(blocked.code).toBe('purge_blocked');

      const lead = await owner.ok(api.leads.create, {
        body: { name: 'Petra Private', phone: `604 555 ${provider === 'mysql' ? '28' : '18'}12` },
      });
      const wrong = await owner.fails(api.retention.request, {
        body: { kind: 'lead', id: lead.id, confirmName: 'Someone Else', reason: 'Asked' },
      });
      expect(wrong.code).toBe('validation_failed');
      expect((await request('lead', lead.id, '  petra   PRIVATE ')).status).toBe(200);
      expect((await owner.ok(api.leads.get, { params: { id: lead.id } })).purgedAt).not.toBeNull();
      const again = await owner.fails(api.retention.request, {
        body: { kind: 'lead', id: lead.id, confirmName: 'Petra Private', reason: 'Asked' },
      });
      expect(again.code).toBe('already_purged');

      const applicant = await prisma().agentApplication.create({
        data: {
          name: 'Ari Applicant',
          phone: '+16045550179',
          email: 'ari@example.com',
          searchText: 'ari applicant',
          consentText: 'You may contact me.',
          consentAt: new Date(),
          createdById: SYSTEM_USER_ID,
        },
      });
      expect((await request('applicant', applicant.id, 'Ari Applicant')).status).toBe(200);
      expect(
        await prisma().agentApplication.findUniqueOrThrow({ where: { id: applicant.id } }),
      ).toMatchObject({ name: '', email: '', phone: '' });
      const audit = await prisma().auditLog.findFirstOrThrow({
        where: { action: 'retention.requested', entityId: applicant.id },
      });
      expect(audit.entity).toBe('agent_application');
      const changed = await owner.fails(
        api.applicants.update,
        { params: { id: applicant.id }, body: { status: 'accepted' } },
        { version: applicant.version + 1 },
      );
      expect(changed.code).toBe('already_purged');

      // An open exception, such as R2 (paid after a cancel), keeps the customer until it is settled.
      const disputed = await createOrder({
        customer: {
          type: 'person',
          firstName: 'Ezra',
          lastName: 'Exception',
          phone: '604-555-0180',
          email: 'ezra@example.com',
        },
      });
      await move(disputed.id, 'cancelled', { reason: 'Changed their mind' });
      await prisma().orderException.create({
        data: {
          orderId: disputed.id,
          ruleCode: 'R2',
          severity: 'error',
          createdById: SYSTEM_USER_ID,
        },
      });
      const held = await owner.fails(api.retention.request, {
        body: {
          kind: 'customer',
          id: disputed.customer.id,
          confirmName: 'Ezra Exception',
          reason: 'Asked',
        },
      });
      expect(held).toMatchObject({
        code: 'purge_blocked',
        detail: expect.stringMatching(/exception/),
      });
      expect((await dataEntry.raw(toHttpRequest(api.retention.summary))).status).toBe(403);
    });

    it('removes lookup log rows only once they are past their period', async () => {
      const row = { accountHash: 'd'.repeat(64), clientHash: 'e'.repeat(64), found: false };
      const createdById = SYSTEM_USER_ID;
      const old = await prisma().statusLookup.create({
        data: { ...row, createdById, createdAt: new Date(Date.now() - 40 * 86_400_000) },
      });
      const recent = await prisma().statusLookup.create({
        data: { ...row, createdById, createdAt: new Date(Date.now() - 10 * 86_400_000) },
      });
      await world.app.nest.get(RetentionService).dailyCleanUp();
      const left = await prisma().statusLookup.findMany({
        where: { id: { in: [old.id, recent.id] } },
        select: { id: true },
      });
      expect(left).toEqual([{ id: recent.id }]);
    });
  });
});
