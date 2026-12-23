import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { INITIAL_POLICY } from '@crm/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toMysqlSchema } from '../scripts/generate-mysql-schema.js';
import {
  createPrismaClient,
  databaseProvider,
  loadPolicy,
  seed,
  SYSTEM_USER_ID,
  type PrismaClient,
} from '../src/index.js';
import { startServer, type TestServer } from './servers.js';

const createdById = SYSTEM_USER_ID;
const day = (date: string) => new Date(date);
const schemaOf = (provider: string) =>
  readFileSync(new URL(`../prisma/${provider}/schema.prisma`, import.meta.url), 'utf8');

it('reads the database type from the URL and refuses anything else', () => {
  expect(databaseProvider('postgres://h/d')).toBe('postgresql');
  expect(databaseProvider('postgresql://h/d')).toBe('postgresql');
  expect(databaseProvider('mysql://h/d')).toBe('mysql');
  expect(() => databaseProvider('sqlite://d')).toThrow('must start with');
});

it('keeps the MySQL schema generated from the PostgreSQL one', () => {
  expect(schemaOf('mysql')).toBe(toMysqlSchema(schemaOf('postgresql')));
});

describe.each(['postgresql', 'mysql'] as const)('%s', (provider) => {
  let server: TestServer;
  let prisma: PrismaClient;

  const runPrisma = (...args: string[]) =>
    execFileSync('pnpm', ['exec', 'prisma', ...args], {
      env: { ...process.env, DATABASE_URL: server.url },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

  beforeAll(async () => {
    server = await startServer(provider);
    runPrisma('migrate', 'deploy');
    prisma = createPrismaClient(server.url);
    await seed(prisma);
  }, 180_000);

  afterAll(async () => {
    await prisma.$disconnect();
    await server.stop();
  });

  async function createOrder(saleDate = '2026-09-01', installDate: string | null = null) {
    const agent = await prisma.agent.findFirstOrThrow();
    const source = await prisma.leadSource.findFirstOrThrow();
    const customer = await prisma.customer.create({
      data: { type: 'person', lastName: 'Example', createdById },
    });
    return prisma.order.create({
      data: {
        customerId: customer.id,
        agentId: agent.id,
        sourceId: source.id,
        saleDate: day(saleDate),
        installDate: installDate ? day(installDate) : null,
        attributionRule: 'manual',
        createdById,
      },
    });
  }

  describe('migrations', () => {
    it('produce exactly the Prisma schema', () => {
      const diff = runPrisma(
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        `prisma/${provider}/schema.prisma`,
        '--script',
      );
      expect(diff).toContain('This is an empty migration');
    });
  });

  it.runIf(provider === 'mysql')(
    'stores triggers in a form that a backup can restore',
    async () => {
      // mysqldump writes a file that cannot be restored when the stored body ends with ";".
      const triggers = await prisma.$queryRaw<{ body: string }[]>`
      SELECT action_statement AS body FROM information_schema.triggers
      WHERE trigger_schema = DATABASE()`;
      expect(triggers.length).toBeGreaterThan(0);
      expect(triggers.filter(({ body }) => body.trim().endsWith(';'))).toEqual([]);
    },
  );

  describe('seed', () => {
    it('can run again without duplicating or overwriting data', async () => {
      const before = await prisma.productAlias.count();
      await prisma.agent.update({ where: { code: 'KM' }, data: { displayName: 'Renamed' } });
      await seed(prisma);
      expect(await prisma.productAlias.count()).toBe(before);
      expect(await prisma.role.count()).toBe(7);
      expect(await prisma.agent.findUnique({ where: { code: 'KM' } })).toMatchObject({
        displayName: 'Renamed',
      });
    });
  });

  describe('policy versions', () => {
    it('uses the version in force on the date and keeps the earlier one', async () => {
      await prisma.policyVersion.create({
        data: {
          version: 2,
          effectiveFrom: day('2027-01-01'),
          config: { ...INITIAL_POLICY, bookingContact: 'phone' },
          reason: 'Email no longer required',
          createdById,
        },
      });
      expect(await loadPolicy(prisma, '2026-12-31')).toEqual({
        version: 1,
        config: INITIAL_POLICY,
      });
      expect(await loadPolicy(prisma, '2027-01-01')).toMatchObject({
        version: 2,
        config: { bookingContact: 'phone' },
      });
      await expect(loadPolicy(prisma, '2025-12-31')).rejects.toThrow('No business policy');
    });

    it('cannot be edited', async () => {
      await expect(
        prisma.policyVersion.update({ where: { version: 1 }, data: { reason: 'x' } }),
      ).rejects.toThrow('UPDATE on policy_versions is not allowed');
    });
  });

  describe('data protection', () => {
    it('keeps event history append-only', async () => {
      const order = await createOrder();
      const event = await prisma.serviceEvent.create({
        data: {
          orderId: order.id,
          toStatus: 'booked',
          occurredAt: new Date(),
          origin: 'user',
          policyVersion: 1,
          createdById,
        },
      });
      const where = { id: event.id };
      await expect(prisma.serviceEvent.update({ where, data: { reason: 'x' } })).rejects.toThrow(
        'UPDATE on service_events is not allowed',
      );
      await expect(prisma.serviceEvent.delete({ where })).rejects.toThrow(
        'DELETE on service_events is not allowed',
      );
      expect(await prisma.serviceEvent.count({ where })).toBe(1);
    });

    it('keeps the agent pay ledger append-only and its amounts consistent', async () => {
      const { id: orderId, agentId } = await createOrder('2026-09-01', '2026-09-10');
      const row = {
        agentId,
        period: day('2026-09-01'),
        occurredOn: day('2026-09-10'),
        policyVersion: 1,
        createdById,
      };
      const earn = { ...row, orderId, kind: 'earned' as const };
      const idempotencyKey = `agent-pay:earned:${orderId}`;
      const earned = await prisma.agentLedgerEntry.create({
        data: { ...earn, amountCents: 5000n, idempotencyKey },
      });
      await expect(
        prisma.agentLedgerEntry.create({ data: { ...earn, amountCents: 1n, idempotencyKey } }),
      ).rejects.toMatchObject({ code: 'P2002' });
      await expect(
        prisma.agentLedgerEntry.create({ data: { ...earn, amountCents: 1n, idempotencyKey: 'x' } }),
      ).rejects.toThrow('agent_ledger_one_per_order');
      await expect(
        prisma.agentLedgerEntry.update({ where: { id: earned.id }, data: { reason: 'x' } }),
      ).rejects.toThrow('UPDATE on agent_ledger is not allowed');
      await expect(prisma.agentLedgerEntry.delete({ where: { id: earned.id } })).rejects.toThrow(
        'DELETE on agent_ledger is not allowed',
      );
      await expect(
        prisma.agentLedgerEntry.create({ data: { ...row, kind: 'payment', amountCents: 100n } }),
      ).rejects.toThrow('agent_ledger_amount_matches_kind');
      await expect(
        prisma.agentLedgerEntry.create({ data: { ...row, kind: 'adjustment', amountCents: 100n } }),
      ).rejects.toThrow('agent_ledger_amount_matches_kind');
      await expect(
        prisma.agentLedgerEntry.create({
          data: { ...row, period: day('2026-09-02'), kind: 'payment', amountCents: -100n },
        }),
      ).rejects.toThrow('agent_ledger_period_is_month');
    });

    it('keeps agent rates consistent with their scope', async () => {
      const { id: productId } = await prisma.product.findFirstOrThrow();
      const { id: agentId } = await prisma.agent.findFirstOrThrow();
      const rate = { productId, effectiveFrom: day('2026-01-01'), createdById };
      const created = await prisma.agentRate.create({
        data: { ...rate, scopeKey: agentId, agentId, amountCents: 5000n },
      });
      await expect(
        prisma.agentRate.create({
          data: { ...rate, scopeKey: 'default', agentId, amountCents: 1n },
        }),
      ).rejects.toThrow('agent_rates_scope_matches_agent');
      await expect(
        prisma.agentRate.create({ data: { ...rate, scopeKey: 'default', amountCents: -1n } }),
      ).rejects.toThrow('agent_rates_amount_not_negative');
      await expect(prisma.agentRate.delete({ where: { id: created.id } })).rejects.toThrow(
        'DELETE on agent_rates is not allowed',
      );
    });

    it('refuses a hard delete and allows a soft delete', async () => {
      const { id } = await createOrder();
      await expect(prisma.order.delete({ where: { id } })).rejects.toThrow(
        'DELETE on orders is not allowed',
      );
      const order = await prisma.order.update({ where: { id }, data: { deletedAt: new Date() } });
      expect(order.deletedAt).not.toBeNull();
    });

    it('rejects impossible rows', async () => {
      await expect(createOrder('2026-09-02', '2026-09-01')).rejects.toThrow(
        'orders_install_after_sale',
      );
      await expect(
        prisma.customer.create({ data: { type: 'business', lastName: 'Example', createdById } }),
      ).rejects.toThrow('customers_name_matches_type');
      const { id } = await createOrder();
      await expect(
        prisma.order.update({ where: { id }, data: { relatedOrderId: id, linkType: 'renewal' } }),
      ).rejects.toThrow('orders_link_not_self');
    });

    it('allows one open exception per rule and order, and a new one after it is resolved', async () => {
      const { id: orderId } = await createOrder();
      const data = { orderId, ruleCode: 'R1', severity: 'error', createdById } as const;
      const first = await prisma.orderException.create({ data });
      await expect(prisma.orderException.create({ data })).rejects.toMatchObject({ code: 'P2002' });
      await prisma.orderException.update({ where: { id: first.id }, data: { status: 'resolved' } });
      await expect(prisma.orderException.create({ data })).resolves.toBeDefined();
    });

    it('lets a lead note change only by its purge, once, and never be deleted', async () => {
      const status = await prisma.leadStatus.findFirstOrThrow();
      const lead = await prisma.lead.create({
        data: {
          channel: 'website',
          name: 'Example Lead',
          phone: '+15550000000',
          searchText: 'example lead',
          statusId: status.id,
          createdById,
        },
      });
      const note = await prisma.leadNote.create({
        data: { leadId: lead.id, body: 'Call back', createdById },
      });
      const where = { id: note.id };
      await expect(prisma.leadNote.update({ where, data: { body: 'Edited' } })).rejects.toThrow(
        'UPDATE on lead_notes is not allowed',
      );
      await expect(
        prisma.leadNote.update({ where, data: { purgedAt: new Date(), createdById: lead.id } }),
      ).rejects.toThrow('UPDATE on lead_notes is not allowed');
      await expect(
        prisma.leadNote.update({ where, data: { body: 'Rewritten', purgedAt: new Date() } }),
      ).rejects.toThrow('UPDATE on lead_notes is not allowed');
      await prisma.leadNote.update({ where, data: { body: '', purgedAt: new Date() } });
      await expect(prisma.leadNote.update({ where, data: { body: 'Back' } })).rejects.toThrow(
        'UPDATE on lead_notes is not allowed',
      );
      await expect(prisma.leadNote.delete({ where })).rejects.toThrow(
        'DELETE on lead_notes is not allowed',
      );
      // A blank phone is allowed only on a purged lead.
      await expect(
        prisma.lead.update({ where: { id: lead.id }, data: { phone: '' } }),
      ).rejects.toThrow('leads_phone_is_e164');
      await prisma.lead.update({
        where: { id: lead.id },
        data: { phone: '', purgedAt: new Date() },
      });
    });

    it('deletes status lookup rows only once they are a week old, and never changes them', async () => {
      const row = {
        accountHash: 'a'.repeat(64),
        clientHash: 'b'.repeat(64),
        found: false,
        createdById,
      };
      const old = await prisma.statusLookup.create({
        data: { ...row, createdAt: new Date(Date.now() - 8 * 86_400_000) },
      });
      const recent = await prisma.statusLookup.create({
        data: { ...row, createdAt: new Date(Date.now() - 6 * 86_400_000) },
      });
      await expect(
        prisma.statusLookup.update({ where: { id: old.id }, data: { found: true } }),
      ).rejects.toThrow('UPDATE on status_lookups is not allowed');
      await expect(prisma.statusLookup.delete({ where: { id: recent.id } })).rejects.toThrow(
        'younger than 7 days',
      );
      await prisma.statusLookup.delete({ where: { id: old.id } });
      expect(await prisma.statusLookup.count({ where: { id: { in: [old.id, recent.id] } } })).toBe(
        1,
      );
    });

    it('refuses the same import file until the first import is rolled back', async () => {
      const data = { fileName: 'a.csv', fileHash: 'a'.repeat(64), storageKey: 'a', createdById };
      const first = await prisma.import.create({ data });
      await expect(prisma.import.create({ data })).rejects.toMatchObject({ code: 'P2002' });
      await prisma.import.update({ where: { id: first.id }, data: { status: 'rolled_back' } });
      await expect(prisma.import.create({ data })).resolves.toBeDefined();
    });
  });

  describe('same behaviour on both databases', () => {
    it('keeps accents, letter case, dates, times and large amounts exact', async () => {
      const { id: orderId } = await createOrder('2026-09-30', '2026-10-01');
      const occurredAt = new Date('2026-11-01T06:30:00.123Z');
      const { id } = await prisma.payoutEvent.create({
        data: {
          orderId,
          toStatus: 'paid',
          amountCents: 9_007_199_254_740_993n,
          occurredAt,
          origin: 'user',
          policyVersion: 1,
          createdById,
        },
      });
      expect(await prisma.payoutEvent.findUnique({ where: { id } })).toMatchObject({
        amountCents: 9_007_199_254_740_993n,
        occurredAt,
      });
      expect(await prisma.order.findUnique({ where: { id: orderId } })).toMatchObject({
        saleDate: day('2026-09-30'),
        installDate: day('2026-10-01'),
      });
      await prisma.customer.create({ data: { type: 'person', lastName: 'Côté', createdById } });
      expect(await prisma.customer.count({ where: { lastName: 'Côté' } })).toBe(1);
      expect(await prisma.customer.count({ where: { lastName: 'Cote' } })).toBe(0);
      expect(await prisma.customer.count({ where: { lastName: 'CÔTÉ' } })).toBe(0);
    });

    it('rejects an invalid phone and a duplicate active email', async () => {
      await expect(
        prisma.customer.create({
          data: { type: 'person', lastName: 'A', phone: '6045550123', createdById },
        }),
      ).rejects.toThrow('customers_phone_e164');
      const user = { email: 'a@example.test', displayName: 'A' };
      const first = await prisma.user.create({ data: user });
      const again = { ...user, email: 'A@EXAMPLE.TEST' };
      await expect(prisma.user.create({ data: again })).rejects.toMatchObject({ code: 'P2002' });
      await prisma.user.update({ where: { id: first.id }, data: { deletedAt: new Date() } });
      await expect(prisma.user.create({ data: again })).resolves.toBeDefined();
    });

    it('rolls back every write when a transaction fails', async () => {
      const before = await prisma.customer.count();
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.customer.create({ data: { type: 'person', lastName: 'B', createdById } });
          throw new Error('stop');
        }),
      ).rejects.toThrow('stop');
      expect(await prisma.customer.count()).toBe(before);
    });
  });
});
