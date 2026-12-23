import type { ActivePolicy, Import, ImportRow, Prisma, PrismaClient } from '@crm/db';
import {
  COMMISSION_TRANSITIONS,
  createImportReport,
  inferOrderType,
  planImportRow,
  SERVICE_TRANSITIONS,
  catchUpPath,
  type ColumnMapping,
  type ImportIssue,
  type ImportOptions,
  type ImportReferences,
  type PlannedOrder,
  type RowPlan,
} from '@crm/domain';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { SYSTEM_ACTOR } from '../common/actor.js';
import { audit } from '../common/audit.js';
import { toDate, toIsoDate } from '../common/format.js';
import { PolicyService, type Today } from '../common/policy.service.js';
import { PRISMA } from '../common/tokens.js';
import { buildSearchText } from '../orders/order-view.js';
import { Reconciler } from '../orders/reconciler.js';
import { toDbType } from '../orders/order-type.js';
import { loadStatusBook, type StatusBook } from '../orders/status-book.js';
import { setCommission, setService, updateOrder } from '../orders/status-writer.js';
import { importOptions, readMapping, type ImportStats, type RowResult } from './import-view.js';

const CHECK_CHUNK = 200;
const COMMIT_CHUNK = 100;
const LOCK_MS = 5 * 60 * 1000;
const COMMIT_TIMEOUT_MS = 120_000;

const matchSelect = {
  id: true,
  version: true,
  serviceStatus: true,
  statusId: true,
  commissionStatus: true,
  installDate: true,
  saleDate: true,
  orderNumber: true,
  accountId: true,
  serviceAddressId: true,
  account: { select: { number: true } },
  customer: true,
} satisfies Prisma.OrderSelect;
type Match = Prisma.OrderGetPayload<{ select: typeof matchSelect }>;

const json = (value: unknown) => value as Prisma.InputJsonValue;

const savedAs = (
  saleDate: Date | string,
  service: string,
  commission: string,
): NonNullable<RowResult['saved']> => ({
  month: (typeof saleDate === 'string' ? saleDate : toIsoDate(saleDate)).slice(0, 7),
  service,
  commission,
});

const contentHasNoContact = (mapping: ColumnMapping): boolean => {
  const fields = Object.values(mapping);
  return !fields.includes('phone') && !fields.includes('email');
};

/** Fields that are blank on the order and known in the file. */
const blanks = (order: Match, planned: PlannedOrder): string[] => [
  ...(!order.installDate && planned.installDate ? ['installDate'] : []),
  ...(!order.orderNumber && planned.orderNumber ? ['orderNumber'] : []),
  ...(!order.accountId && planned.account ? ['accountId'] : []),
  ...(!order.serviceAddressId && planned.address ? ['serviceAddressId'] : []),
  ...(!order.customer.phone && planned.customer.phone ? ['phone'] : []),
  ...(!order.customer.email && planned.customer.email ? ['email'] : []),
];

const actionFor = (order: Match | null, planned: PlannedOrder): RowResult['action'] => {
  if (!order) return 'create';
  const isAhead =
    catchUpPath(SERVICE_TRANSITIONS, order.serviceStatus, planned.service)?.length === 0 &&
    catchUpPath(COMMISSION_TRANSITIONS, order.commissionStatus, planned.commission)?.length === 0;
  return isAhead && blanks(order, planned).length === 0 ? 'unchanged' : 'update';
};

@Injectable()
export class ImportProcessor {
  private readonly logger = new Logger(ImportProcessor.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PolicyService) private readonly policies: PolicyService,
    @Inject(Reconciler) private readonly reconciler: Reconciler,
  ) {}

  /** Takes one waiting import and finishes its current step. Returns false when none waits. */
  async runNext(): Promise<boolean> {
    const now = new Date();
    const waiting = {
      status: { in: ['uploaded', 'committing'] },
      deletedAt: null,
      OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
    } satisfies Prisma.ImportWhereInput;
    const next = await this.prisma.import.findFirst({ where: waiting, orderBy: { id: 'asc' } });
    if (!next) return false;
    const { count } = await this.prisma.import.updateMany({
      where: { ...waiting, id: next.id },
      data: { lockedUntil: new Date(now.getTime() + LOCK_MS) },
    });
    if (count === 0) return true;
    try {
      await (next.status === 'uploaded' ? this.check(next) : this.commit(next));
    } catch (error) {
      this.logger.error(`Import ${next.id} failed`, error instanceof Error ? error.stack : error);
      // A failed commit keeps its progress, and "commit" can be called again to continue.
      await this.prisma.import.update({
        where: { id: next.id },
        data: {
          status: next.status === 'uploaded' ? 'failed' : 'previewed',
          lockedUntil: null,
          error: 'The step stopped because of a server error. The log has the details.',
          version: { increment: 1 },
        },
      });
    }
    return true;
  }

  private async check(item: Import): Promise<void> {
    const mapping = readMapping(item.mapping);
    const options = importOptions(item);
    const report = createImportReport();
    const context = await this.policies.current(this.prisma);
    const references = await this.loadReferences();
    const stats: ImportStats = {
      create: 0,
      update: 0,
      unchanged: 0,
      warnings: 0,
      errors: 0,
      usesUnconfirmedPolicy: false,
    };
    for await (const rows of this.chunks(item.id, 0, CHECK_CHUNK)) {
      await this.prisma.$transaction(
        async (tx) => {
          for (const row of rows) {
            const plan = this.plan(row, mapping, options, references, context.policy);
            report.add(plan.facts);
            const status = !plan.order ? 'error' : this.hasWarning(plan) ? 'warning' : 'valid';
            const action =
              plan.order && actionFor(await this.findMatch(tx, plan.order, item.id), plan.order);
            if (action) stats[action] += 1;
            if (status === 'warning') stats.warnings += 1;
            if (status === 'error') stats.errors += 1;
            stats.usesUnconfirmedPolicy ||= plan.usesUnconfirmedPolicy;
            await tx.importRow.update({
              where: { id: row.id },
              data: {
                status,
                issues: json(plan.issues),
                ...(action && { result: { action } }),
                version: { increment: 1 },
              },
            });
          }
          await this.extendLock(tx, item.id);
        },
        { timeout: COMMIT_TIMEOUT_MS },
      );
    }
    await this.prisma.import.update({
      where: { id: item.id },
      data: {
        status: 'previewed',
        stats: json({ ...stats, report: report.result() }),
        error: null,
        lockedUntil: null,
        version: { increment: 1 },
      },
    });
  }

  private async commit(item: Import): Promise<void> {
    const mapping = readMapping(item.mapping);
    const options = importOptions(item);
    const context = await this.policies.current(this.prisma);
    const references = await this.loadReferences();
    for await (const rows of this.chunks(item.id, item.checkpointRow, COMMIT_CHUNK)) {
      // Rows, orders and progress are saved together, so a restart continues exactly here.
      await this.prisma.$transaction(
        async (tx) => {
          const statuses = await loadStatusBook(tx);
          for (const row of rows) {
            const plan = this.plan(row, mapping, options, references, context.policy);
            if (!plan.order) continue;
            const result = await this.commitRow(tx, item, row, plan.order, plan.issues, {
              ...context,
              statuses,
            });
            await tx.importRow.update({
              where: { id: row.id },
              data: {
                status: 'committed',
                result: json(result),
                orderId: result.orderId ?? null,
                version: { increment: 1 },
              },
            });
          }
          await tx.import.update({
            where: { id: item.id },
            data: { checkpointRow: rows.at(-1)?.rowNumber ?? 0 },
          });
          await this.extendLock(tx, item.id);
        },
        { timeout: COMMIT_TIMEOUT_MS },
      );
    }
    await this.prisma.$transaction(async (tx) => {
      if (contentHasNoContact(mapping)) {
        await tx.orderException.create({
          data: {
            ruleCode: 'IMPORT_NO_CONTACT_COLUMNS',
            severity: 'warning',
            details: { importId: item.id, rows: item.rowCount },
            createdById: SYSTEM_ACTOR.userId,
          },
        });
      }
      await tx.import.update({
        where: { id: item.id },
        data: {
          status: 'committed',
          committedAt: new Date(),
          error: null,
          lockedUntil: null,
          version: { increment: 1 },
        },
      });
      await audit(tx, SYSTEM_ACTOR, 'import.committed', 'import', item.id, { rows: item.rowCount });
    });
  }

  private async commitRow(
    tx: Prisma.TransactionClient,
    item: Import,
    row: ImportRow,
    planned: PlannedOrder,
    issues: readonly ImportIssue[],
    context: Today & { statuses: StatusBook },
  ): Promise<RowResult> {
    const match = await this.findMatch(tx, planned, item.id);
    const result = match
      ? await this.updateMatch(tx, match, planned, context.policy, context.statuses)
      : await this.createOrder(tx, row, planned, context.policy, context.statuses);
    const { orderId } = result;
    if (!orderId || result.action === 'unchanged') return result;
    await this.reconciler.checkOrder(tx, orderId, context.policy, context.today);
    // The status rules describe a conflict better than the import does, so one exception is enough.
    const hasStatusRule =
      issues.some((issue) => issue.code === 'STATUS_CONFLICT') &&
      (await tx.orderException.count({
        where: {
          orderId,
          status: { in: ['open', 'in_progress'] },
          ruleCode: { in: ['R1', 'R2', 'R3'] },
        },
      })) > 0;
    const warnings = issues.filter(
      (issue) =>
        issue.severity === 'warning' && !(hasStatusRule && issue.code === 'STATUS_CONFLICT'),
    );
    if (warnings.length > 0) {
      await tx.orderException.createMany({
        data: warnings.map((issue) => ({
          orderId,
          importRowId: row.id,
          ruleCode: issue.code,
          severity: 'warning' as const,
          details: { message: issue.message, importId: item.id },
          createdById: SYSTEM_ACTOR.userId,
        })),
        skipDuplicates: true,
      });
    }
    return result;
  }

  private async createOrder(
    tx: Prisma.TransactionClient,
    row: ImportRow,
    planned: PlannedOrder,
    policy: ActivePolicy,
    statuses: StatusBook,
  ): Promise<RowResult> {
    const createdById = SYSTEM_ACTOR.userId;
    const customer = await this.resolveCustomer(tx, planned);
    const address =
      planned.address &&
      (await tx.address.create({
        data: { ...planned.address, customerId: customer.id, createdById },
        select: { id: true },
      }));
    const products = await tx.product.findMany({
      where: { code: { in: planned.productCodes } },
      select: { id: true, code: true, category: true },
    });
    const productIds = new Map(products.map((product) => [product.code, product.id]));
    const accountId = planned.account && (await this.resolveAccount(tx, planned.account));
    const sharesAccount =
      accountId !== null && (await tx.order.count({ where: { accountId, deletedAt: null } })) > 0;
    const initial = statuses.defaultFor(planned.service);
    const event = {
      origin: 'legacy_import' as const,
      policyVersion: policy.version,
      createdById,
    };
    const order = await tx.order.create({
      data: {
        customerId: customer.id,
        serviceAddressId: address?.id ?? null,
        accountId,
        agentId: planned.agentId,
        sourceId: planned.sourceId,
        importRowId: row.id,
        orderNumber: planned.orderNumber,
        saleDate: toDate(planned.saleDate),
        installDate: planned.installDate && toDate(planned.installDate),
        serviceStatus: planned.service,
        statusId: initial.id,
        orderType: toDbType(
          inferOrderType({
            customerType: customer.type,
            productCategories: products.map((product) => product.category),
          }),
        ),
        commissionStatus: planned.commission,
        isRenewal: planned.isRenewal,
        refFlag: planned.refFlag,
        attributionRule: 'folder',
        portalLogin: planned.portalLogin,
        searchText: buildSearchText({
          customer,
          accountNumber: planned.account?.number ?? null,
          orderNumber: planned.orderNumber,
        }),
        createdById,
        lines: {
          create: planned.productCodes.flatMap((code, index) => {
            const productId = productIds.get(code);
            return productId ? [{ productId, isBase: index === 0, createdById }] : [];
          }),
        },
        // Opening balances: they record the spreadsheet's state without passing the transitions.
        serviceEvents: {
          create: {
            ...event,
            toStatus: planned.service,
            toStatusId: initial.id,
            occurredAt: toDate(
              planned.service === 'installed' && planned.installDate
                ? planned.installDate
                : planned.saleDate,
            ),
          },
        },
        payoutEvents: {
          create: {
            ...event,
            toStatus: planned.commission,
            legacyValue: planned.legacyPayout,
            occurredAt: toDate(planned.installDate ?? planned.saleDate),
          },
        },
        ...(planned.note && { notes: { create: { body: planned.note, createdById } } }),
        ...(sharesAccount && {
          exceptions: { create: { ruleCode: 'R7', severity: 'warning', createdById } },
        }),
      },
      select: { id: true },
    });
    return {
      action: 'create',
      orderId: order.id,
      saved: savedAs(planned.saleDate, planned.service, planned.commission),
    };
  }

  private async updateMatch(
    tx: Prisma.TransactionClient,
    order: Match,
    planned: PlannedOrder,
    policy: ActivePolicy,
    statuses: StatusBook,
  ): Promise<RowResult> {
    const action = actionFor(order, planned);
    if (action === 'unchanged') {
      return {
        action,
        orderId: order.id,
        saved: savedAs(order.saleDate, order.serviceStatus, order.commissionStatus),
      };
    }
    const filled = blanks(order, planned);
    const fills = (field: string) => filled.includes(field);
    const createdById = SYSTEM_ACTOR.userId;

    if (fills('phone') || fills('email')) {
      await tx.customer.update({
        where: { id: order.customer.id },
        data: {
          ...(fills('phone') && { phone: planned.customer.phone }),
          ...(fills('email') && { email: planned.customer.email }),
          version: { increment: 1 },
        },
      });
    }
    const address =
      fills('serviceAddressId') && planned.address
        ? await tx.address.create({
            data: { ...planned.address, customerId: order.customer.id, createdById },
            select: { id: true },
          })
        : null;
    const accountId =
      fills('accountId') && planned.account ? await this.resolveAccount(tx, planned.account) : null;
    let version = await updateOrder(tx, order, {
      ...(fills('installDate') &&
        planned.installDate && { installDate: toDate(planned.installDate) }),
      ...(fills('orderNumber') && { orderNumber: planned.orderNumber }),
      ...(address && { serviceAddressId: address.id }),
      ...(accountId && { accountId }),
      searchText: buildSearchText({
        customer: order.customer,
        accountNumber: order.account?.number ?? planned.account?.number ?? null,
        orderNumber: order.orderNumber ?? planned.orderNumber,
      }),
    });

    const details = {
      actorId: createdById,
      policyVersion: policy.version,
      origin: 'import' as const,
      occurredAt: new Date(),
      reason: 'Updated from an imported file',
    };
    const servicePath = catchUpPath(SERVICE_TRANSITIONS, order.serviceStatus, planned.service);
    const before = statuses.current(order);
    let { serviceStatus, commissionStatus } = order;
    let statusId: string = before.id;
    // A file names stages only, so each step lands on the stage's default status.
    for (const to of servicePath ?? []) {
      const status = statuses.defaultFor(to);
      version = await setService(
        tx,
        { id: order.id, version, serviceStatus, statusId },
        status,
        details,
      );
      serviceStatus = to;
      statusId = status.id;
    }
    const commissionPath = catchUpPath(
      COMMISSION_TRANSITIONS,
      commissionStatus,
      planned.commission,
    );
    for (const to of servicePath ? (commissionPath ?? []) : []) {
      version = await setCommission(tx, { id: order.id, version, commissionStatus }, to, details);
      commissionStatus = to;
    }
    if (!servicePath || !commissionPath) {
      await tx.orderException.createMany({
        data: [
          {
            orderId: order.id,
            ruleCode: 'IMPORT_STATUS_BLOCKED',
            severity: 'warning',
            details: { service: planned.service, commission: planned.commission },
            createdById,
          },
        ],
        skipDuplicates: true,
      });
    }
    await audit(tx, SYSTEM_ACTOR, 'order.import_updated', 'order', order.id, {
      filled,
      service: { from: order.serviceStatus, to: serviceStatus },
      commission: { from: order.commissionStatus, to: commissionStatus },
    });
    return {
      action,
      orderId: order.id,
      saved: savedAs(order.saleDate, serviceStatus, commissionStatus),
      before: {
        service: order.serviceStatus,
        statusId: before.id,
        commission: order.commissionStatus,
        filled,
      },
    };
  }

  /**
   * Matches by account, then order number, then the same name, postal code and sale date. The last
   * rule does not apply when both sides have different accounts, because one person can buy twice.
   */
  private async findMatch(
    tx: Prisma.TransactionClient,
    planned: PlannedOrder,
    importId: string,
  ): Promise<Match | null> {
    // Two rows of one file are two sales, so a row never matches an order from its own import.
    const fromElsewhere: Prisma.OrderWhereInput = {
      OR: [{ importRowId: null }, { importRow: { importId: { not: importId } } }],
    };
    const find = (where: Prisma.OrderWhereInput) =>
      tx.order.findFirst({
        where: { AND: [where, fromElsewhere], deletedAt: null },
        orderBy: { id: 'asc' },
        select: matchSelect,
      });
    if (planned.account) {
      const match = await find({
        account: { provider: 'rogers', number: planned.account.number },
      });
      if (match) return match;
    }
    if (planned.orderNumber) {
      const match = await find({ provider: 'rogers', orderNumber: planned.orderNumber });
      if (match) return match;
    }
    if (!planned.address?.postalCode) return null;
    const match = await find({
      saleDate: toDate(planned.saleDate),
      serviceAddress: { postalCode: planned.address.postalCode },
      customer: this.sameName(planned),
    });
    return match?.account && planned.account ? null : match;
  }

  private sameName({ customer }: PlannedOrder): Prisma.CustomerWhereInput {
    return customer.type === 'business'
      ? { legalName: customer.legalName }
      : { firstName: customer.firstName, lastName: customer.lastName };
  }

  private async resolveCustomer(tx: Prisma.TransactionClient, planned: PlannedOrder) {
    const { customer } = planned;
    const contact = [
      ...(customer.phone ? [{ phone: customer.phone }] : []),
      ...(customer.email ? [{ email: customer.email }] : []),
    ];
    const known =
      contact.length > 0
        ? await tx.customer.findFirst({
            where: { ...this.sameName(planned), OR: contact, deletedAt: null },
            orderBy: { id: 'asc' },
          })
        : null;
    return known ?? tx.customer.create({ data: { ...customer, createdById: SYSTEM_ACTOR.userId } });
  }

  private async resolveAccount(
    tx: Prisma.TransactionClient,
    { number, type }: NonNullable<PlannedOrder['account']>,
  ): Promise<string> {
    const key = { provider: 'rogers', number };
    const account = await tx.account.upsert({
      where: { provider_number: key },
      create: { ...key, type, createdById: SYSTEM_ACTOR.userId },
      update: {},
      select: { id: true },
    });
    return account.id;
  }

  private plan(
    row: ImportRow,
    mapping: ColumnMapping,
    options: ImportOptions,
    references: ImportReferences,
    policy: ActivePolicy,
  ): RowPlan {
    return planImportRow(
      row.raw as Record<string, string>,
      mapping,
      references,
      policy.config,
      options,
    );
  }

  private hasWarning(plan: RowPlan): boolean {
    return plan.issues.some((issue) => issue.severity === 'warning');
  }

  private async loadReferences(): Promise<ImportReferences> {
    const live = { deletedAt: null };
    const [agents, aliases, sources, products] = await Promise.all([
      this.prisma.agent.findMany({ where: live }),
      this.prisma.agentAlias.findMany({ where: { ...live, system: 'folder' } }),
      this.prisma.leadSource.findMany({ where: live }),
      this.prisma.productAlias.findMany({ where: live, include: { product: true } }),
    ]);
    return {
      agents: new Map([
        ...aliases.map(({ alias, agentId }) => [alias.toUpperCase(), agentId] as const),
        ...agents.map(({ code, id }) => [code, id] as const),
      ]),
      sources: new Map(sources.map(({ code, id }) => [code, id])),
      products: new Map(products.map(({ alias, product }) => [alias, product.code])),
    };
  }

  private async *chunks(
    importId: string,
    after: number,
    size: number,
  ): AsyncGenerator<ImportRow[]> {
    let last = after;
    for (;;) {
      const rows = await this.prisma.importRow.findMany({
        where: { importId, rowNumber: { gt: last } },
        orderBy: { rowNumber: 'asc' },
        take: size,
      });
      if (rows.length === 0) return;
      yield rows;
      last = rows.at(-1)?.rowNumber ?? last;
    }
  }

  private async extendLock(tx: Prisma.TransactionClient, id: string): Promise<void> {
    await tx.import.update({
      where: { id },
      data: { lockedUntil: new Date(Date.now() + LOCK_MS) },
    });
  }
}
