import { Prisma, type PrismaClient } from '@crm/db';
import {
  customerPurgeBlock,
  ENDED_SERVICE_STAGES,
  purgeConfirmMatches,
  RETENTION_KINDS,
  retentionCutoffs,
  SETTLED_COMMISSION_STATES,
  shiftDate,
  type IsoDate,
  type RetentionKind,
} from '@crm/domain';
import type { RequestOf, ResponseOf, api } from '@crm/contracts';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit, auditMany } from '../common/audit.js';
import { lockRows, type LockedTable } from '../common/row-locks.js';
import { customerName, toDate } from '../common/format.js';
import { decodeCursor, toPage } from '../common/paging.js';
import { PolicyService } from '../common/policy.service.js';
import { FILE_STORAGE, PRISMA } from '../common/tokens.js';
import type { FileStorage } from '../files/storage.js';
import { buildSearchText } from '../orders/order-view.js';

type Tx = Prisma.TransactionClient;
type Retention = (typeof api)['retention'];

/** Records purged per transaction, so a long purge holds no lock for long. */
const CHUNK = 100;
/** Files of purges this recent are removed again by the daily job, in case a removal failed. */
const FILE_RETRY_DAYS = 30;

interface Purged {
  /** Stored files to remove once the transaction has committed. */
  storageKeys: string[];
}

interface DueRow {
  id: string;
  label: string;
  at: Date;
}

/**
 * Removes personal data once it is no longer needed (spec G14, ADR 0013). A purge blanks the
 * personal fields and keeps every row, so orders, money, events and the audit log never change.
 */
@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    @Inject(PolicyService) private readonly policies: PolicyService,
  ) {}

  async summary(): Promise<ResponseOf<Retention['summary']>> {
    const { today, policy } = await this.policies.current(this.prisma);
    const rules = policy.config.retention;
    const cutoffs = retentionCutoffs(today, rules);
    const counts = await Promise.all(
      RETENTION_KINDS.map((kind) => this.countDue(kind, cutoffs[kind], today)),
    );
    return {
      enabled: rules.enabled,
      months: {
        customers: rules.customerMonths,
        leads: rules.leadMonths,
        applicants: rules.applicantMonths,
        agreements: rules.agreementMonths,
        imports: rules.importMonths,
        statements: rules.statementMonths,
      },
      cutoffs,
      due: Object.fromEntries(RETENTION_KINDS.map((kind, i) => [kind, counts[i] ?? 0])) as Record<
        RetentionKind,
        number
      >,
      lookupLogDays: rules.lookupLogDays,
    };
  }

  async due(query: RequestOf<Retention['due']>['query']): Promise<ResponseOf<Retention['due']>> {
    const { today, policy } = await this.policies.current(this.prisma);
    const cutoff = retentionCutoffs(today, policy.config.retention)[query.kind];
    const after = query.cursor ? decodeCursor(query.cursor) : null;
    if (after && Number.isNaN(Date.parse(after[0]))) {
      throw new ApiError('validation_failed', 'The cursor is not valid.');
    }
    const rows = await this.listDue(query.kind, cutoff, today, after, query.limit + 1);
    return toPage(
      rows,
      query.limit,
      (row) => ({ id: row.id, label: row.label, lastChangeAt: row.at.toISOString() }),
      (row) => row.at.toISOString(),
    );
  }

  /** The scheduled purge of one kind, after a Super Admin confirmed how many records it takes. */
  async purgeDue(
    body: RequestOf<Retention['purge']>['body'],
    actor: Actor,
  ): Promise<ResponseOf<Retention['purge']>> {
    const { today, policy } = await this.policies.current(this.prisma);
    if (!policy.config.retention.enabled) throw new ApiError('retention_disabled');
    const cutoff = retentionCutoffs(today, policy.config.retention)[body.kind];
    const ids = await this.dueIds(body.kind, cutoff, today);
    if (ids.length !== body.count) {
      throw new ApiError(
        'purge_count_changed',
        `${ids.length} records are due now, not ${body.count}. Reload the list and confirm again.`,
      );
    }
    let purged = 0;
    for (let start = 0; start < ids.length; start += CHUNK) {
      const chunk = ids.slice(start, start + CHUNK);
      const result = await this.prisma.$transaction(async (tx) => {
        // Locked, then checked again: a record changed since the count is left alone, and one
        // being changed now waits for this transaction.
        await lockForPurge(tx, body.kind, chunk);
        const still = await this.dueIds(body.kind, cutoff, today, tx, chunk);
        const done = await this.purgeKind(tx, body.kind, still, new Date());
        await auditMany(
          tx,
          actor,
          'retention.purged',
          entityOf(body.kind),
          still.map((entityId) => ({
            entityId,
            diff: { kind: body.kind, policyVersion: policy.version },
          })),
        );
        return { count: still.length, ...done };
      });
      purged += result.count;
      await this.removeFiles(result.storageKeys);
    }
    return { purged };
  }

  /** A privacy request for one person: no waiting period, but never while money is unsettled. */
  async purgeRequest(
    body: RequestOf<Retention['request']>['body'],
    actor: Actor,
  ): Promise<ResponseOf<Retention['request']>> {
    const now = new Date();
    const kind: RetentionKind =
      body.kind === 'customer' ? 'customers' : body.kind === 'lead' ? 'leads' : 'applicants';
    const result = await this.prisma.$transaction(async (tx) => {
      // Locked before the checks, so an order created meanwhile is either seen or refused.
      await lockForPurge(tx, kind, [body.id]);
      const name = await this.requestTarget(tx, body.kind, body.id);
      if (!purgeConfirmMatches(body.confirmName, name)) {
        throw new ApiError('validation_failed', 'The name does not match the record.', [
          { path: 'confirmName', message: "Type the record's name exactly as shown." },
        ]);
      }
      const done = await this.purgeKind(tx, kind, [body.id], now);
      await audit(tx, actor, 'retention.requested', entityOf(kind), body.id, {
        reason: body.reason,
      });
      return done;
    });
    await this.removeFiles(result.storageKeys);
    return { purgedAt: now.toISOString() };
  }

  /**
   * The daily clean-up that needs no confirmation: lookup log rows past their period (hashes
   * only), and stored files of recent purges whose removal failed.
   */
  async dailyCleanUp(): Promise<void> {
    const { today, policy } = await this.policies.current(this.prisma);
    const before = toDate(shiftDate(today, -policy.config.retention.lookupLogDays));
    const { count } = await this.prisma.statusLookup.deleteMany({
      where: { createdAt: { lt: before } },
    });
    if (count > 0) this.logger.log(`Removed ${count} status lookup log rows`);
    const recent = await this.prisma.storedFile.findMany({
      where: { purgedAt: { gte: toDate(shiftDate(today, -FILE_RETRY_DAYS)) } },
      select: { storageKey: true },
    });
    await this.removeFiles(recent.map((file) => file.storageKey));
  }

  private async requestTarget(tx: Tx, kind: 'customer' | 'lead' | 'applicant', id: string) {
    if (kind === 'customer') {
      const customer = await tx.customer.findFirst({
        where: { id },
        select: {
          firstName: true,
          lastName: true,
          legalName: true,
          purgedAt: true,
          orders: {
            select: {
              serviceStatus: true,
              commissionStatus: true,
              deletedAt: true,
              _count: { select: { exceptions: { where: OPEN_EXCEPTION } } },
            },
          },
        },
      });
      if (!customer) throw new ApiError('not_found');
      if (customer.purgedAt) throw new ApiError('already_purged');
      const block = customerPurgeBlock(
        customer.orders.map((order) => ({
          serviceStatus: order.serviceStatus,
          commissionStatus: order.commissionStatus,
          deleted: order.deletedAt !== null,
          hasOpenException: order._count.exceptions > 0,
        })),
      );
      if (block) {
        throw new ApiError(
          'purge_blocked',
          {
            open_order:
              'An order of this customer is still running. Cancel it or wait until it is disconnected.',
            unsettled_commission: 'Commission on an order of this customer is not settled yet.',
            open_exception:
              'An exception on an order of this customer is still open. Resolve it first.',
          }[block],
        );
      }
      return customerName(customer);
    }
    const record =
      kind === 'lead'
        ? await tx.lead.findFirst({ where: { id }, select: { name: true, purgedAt: true } })
        : await tx.agentApplication.findFirst({
            where: { id },
            select: { name: true, purgedAt: true },
          });
    if (!record) throw new ApiError('not_found');
    if (record.purgedAt) throw new ApiError('already_purged');
    return record.name;
  }

  private purgeKind(tx: Tx, kind: RetentionKind, ids: string[], now: Date): Promise<Purged> {
    switch (kind) {
      case 'customers':
        return this.purgeCustomers(tx, ids, now);
      case 'leads':
        return this.purgeLeads(tx, ids, now).then(() => ({ storageKeys: [] }));
      case 'applicants':
        return this.purgeApplicants(tx, ids, now).then(() => ({ storageKeys: [] }));
      case 'agreements':
        return this.purgeFiles(tx, ids, now);
      case 'imports':
        return this.purgeImports(tx, ids, now).then(() => ({ storageKeys: [] }));
      case 'statements':
        return this.purgeStatements(tx, ids, now);
    }
  }

  private async purgeCustomers(tx: Tx, ids: string[], now: Date): Promise<Purged> {
    if (ids.length === 0) return { storageKeys: [] };
    const contact = { firstName: null, phone: null, email: null, purgedAt: now };
    const where = { id: { in: ids }, purgedAt: null };
    // The name columns stay non-null where the database requires a name for the customer type.
    await tx.customer.updateMany({
      where: { ...where, type: 'person' },
      data: { ...contact, lastName: '', legalName: null, version: { increment: 1 } },
    });
    await tx.customer.updateMany({
      where: { ...where, type: 'business' },
      data: { ...contact, lastName: null, legalName: '', version: { increment: 1 } },
    });
    await tx.address.updateMany({
      where: { customerId: { in: ids } },
      data: { unit: null, street: null, city: null, postalCode: null, rawText: '' },
    });
    const orders = await tx.order.findMany({
      where: { customerId: { in: ids } },
      select: {
        id: true,
        orderNumber: true,
        importRowId: true,
        account: { select: { number: true } },
      },
    });
    const orderIds = orders.map((order) => order.id);
    // Without the name, the search text holds only the account and order numbers. Orders that end
    // up with the same text are written together, so most purges take one statement here.
    const blank = { firstName: null, lastName: null, legalName: null };
    const bySearchText = new Map<string, string[]>();
    for (const order of orders) {
      const searchText = buildSearchText({
        customer: blank,
        accountNumber: order.account?.number ?? null,
        orderNumber: order.orderNumber,
      });
      bySearchText.set(searchText, [...(bySearchText.get(searchText) ?? []), order.id]);
    }
    for (const [searchText, sameText] of bySearchText) {
      // The version moves, so an order change read before the purge is refused, not applied.
      await tx.order.updateMany({
        where: { id: { in: sameText } },
        data: { searchText, version: { increment: 1 } },
      });
    }
    // A line's plan text is free text, so it may hold a name or number typed by hand.
    await tx.orderLine.updateMany({
      where: { orderId: { in: orderIds }, detail: { not: null } },
      data: { detail: null, version: { increment: 1 } },
    });
    await tx.note.updateMany({
      where: { orderId: { in: orderIds }, purgedAt: null },
      data: { body: '', purgedAt: now },
    });
    const flagged = await tx.orderException.findMany({
      where: { orderId: { in: orderIds }, importRowId: { not: null } },
      select: { importRowId: true },
    });
    const importRowIds = [
      ...orders.flatMap((order) => (order.importRowId ? [order.importRowId] : [])),
      ...flagged.flatMap((exception) => (exception.importRowId ? [exception.importRowId] : [])),
    ];
    // Every row that created, updated or matched one of the orders, from any import.
    await this.blankImportRows(
      tx,
      { OR: [{ id: { in: importRowIds } }, { orderId: { in: orderIds } }] },
      now,
    );
    // Commission statement rows matched to the orders; the import keeps its applied result by id.
    await tx.reconciliationRow.updateMany({
      where: { orderId: { in: orderIds } },
      data: { cells: [], version: { increment: 1 } },
    });
    // Open exceptions block the purge; this only empties settled ones.
    await tx.orderException.updateMany({
      where: {
        OR: [{ orderId: { in: orderIds } }, { importRowId: { in: importRowIds } }],
        status: { notIn: [...OPEN_EXCEPTION.status.in] },
      },
      data: { details: {} },
    });
    const leads = await tx.lead.findMany({
      where: { convertedOrderId: { in: orderIds }, purgedAt: null },
      select: { id: true },
    });
    await this.purgeLeads(
      tx,
      leads.map((lead) => lead.id),
      now,
    );
    const files = await tx.storedFile.findMany({
      where: {
        purgedAt: null,
        OR: [
          { orderId: { in: orderIds } },
          { agreementItems: { some: { orderId: { in: orderIds } } } },
        ],
      },
      select: { id: true },
    });
    return this.purgeFiles(
      tx,
      files.map((file) => file.id),
      now,
    );
  }

  private async purgeLeads(tx: Tx, ids: string[], now: Date): Promise<void> {
    if (ids.length === 0) return;
    // Campaign tags and the consent wording stay: they describe the ad, not the person.
    await tx.lead.updateMany({
      where: { id: { in: ids }, purgedAt: null },
      data: {
        name: '',
        phone: '',
        email: null,
        address: null,
        postalCode: null,
        message: null,
        searchText: '',
        sourcePage: null,
        referrer: null,
        purgedAt: now,
        version: { increment: 1 },
      },
    });
    await tx.leadNote.updateMany({
      where: { leadId: { in: ids }, purgedAt: null },
      data: { body: '', purgedAt: now },
    });
  }

  private async purgeApplicants(tx: Tx, ids: string[], now: Date): Promise<void> {
    if (ids.length === 0) return;
    await tx.agentApplication.updateMany({
      where: { id: { in: ids }, purgedAt: null },
      data: {
        name: '',
        phone: '',
        email: '',
        city: null,
        experience: null,
        message: null,
        searchText: '',
        sourcePage: null,
        purgedAt: now,
        version: { increment: 1 },
      },
    });
    await tx.agentApplicationNote.updateMany({
      where: { applicationId: { in: ids }, purgedAt: null },
      data: { body: '', purgedAt: now },
    });
  }

  private async purgeFiles(tx: Tx, ids: string[], now: Date): Promise<Purged> {
    if (ids.length === 0) return { storageKeys: [] };
    const files = await tx.storedFile.findMany({
      where: { id: { in: ids }, purgedAt: null },
      select: { id: true, storageKey: true },
    });
    const fileIds = files.map((file) => file.id);
    await tx.storedFile.updateMany({
      where: { id: { in: fileIds } },
      data: { originalName: '', purgedAt: now, version: { increment: 1 } },
    });
    await tx.agreementItem.updateMany({
      where: { fileId: { in: fileIds } },
      data: { fields: Prisma.DbNull, hint: Prisma.DbNull },
    });
    await tx.extractionRun.updateMany({
      where: { fileId: { in: fileIds }, purgedAt: null },
      data: { text: '', fields: {}, purgedAt: now },
    });
    return { storageKeys: files.map((file) => file.storageKey) };
  }

  private async purgeImports(tx: Tx, ids: string[], now: Date): Promise<void> {
    if (ids.length === 0) return;
    await tx.import.updateMany({
      where: { id: { in: ids }, purgedAt: null },
      data: { purgedAt: now, version: { increment: 1 } },
    });
    await this.blankImportRows(tx, { importId: { in: ids } }, now);
  }

  /**
   * Blanks the cells of a statement's rows and removes its file. Amounts, matches and what
   * applying did stay, so the commission history it explains does not change.
   */
  private async purgeStatements(tx: Tx, ids: string[], now: Date): Promise<Purged> {
    if (ids.length === 0) return { storageKeys: [] };
    const statements = await tx.reconciliationImport.findMany({
      where: { id: { in: ids }, purgedAt: null },
      select: { id: true, fileId: true },
    });
    const statementIds = statements.map((statement) => statement.id);
    await tx.reconciliationImport.updateMany({
      where: { id: { in: statementIds } },
      data: { purgedAt: now, version: { increment: 1 } },
    });
    await tx.reconciliationRow.updateMany({
      where: { importId: { in: statementIds } },
      data: { cells: [], version: { increment: 1 } },
    });
    return this.purgeFiles(
      tx,
      statements.map((statement) => statement.fileId),
      now,
    );
  }

  private async blankImportRows(tx: Tx, where: Prisma.ImportRowWhereInput, now: Date) {
    await tx.importRow.updateMany({
      where: { ...where, purgedAt: null },
      data: { raw: {}, issues: [], purgedAt: now },
    });
  }

  /** Removes stored files after their purge committed. A failure is retried by the daily job. */
  private async removeFiles(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      try {
        await this.storage.remove(key);
      } catch (error) {
        this.logger.error(
          `Could not remove the stored file ${key}; the daily job tries again`,
          error instanceof Error ? error.stack : error,
        );
      }
    }
  }

  private countDue(kind: RetentionKind, cutoff: IsoDate, today: IsoDate): Promise<number> {
    const before = toDate(cutoff);
    switch (kind) {
      case 'customers':
        return this.prisma.customer.count({ where: dueCustomers(before) });
      case 'leads':
        return this.prisma.lead.count({ where: dueLeads(before) });
      case 'applicants':
        return this.prisma.agentApplication.count({ where: dueApplicants(before) });
      case 'agreements':
        return this.prisma.storedFile.count({ where: dueFiles(before, toDate(today)) });
      case 'imports':
        return this.prisma.import.count({ where: dueImports(before) });
      case 'statements':
        return this.prisma.reconciliationImport.count({ where: dueStatements(before) });
    }
  }

  /** Ids of every due record of a kind, or of those among `among` that are still due. */
  private async dueIds(
    kind: RetentionKind,
    cutoff: IsoDate,
    today: IsoDate,
    db: Tx = this.prisma,
    among?: string[],
  ): Promise<string[]> {
    const before = toDate(cutoff);
    const only = among ? { id: { in: among } } : {};
    const select = { id: true } as const;
    const orderBy = { id: 'asc' } as const;
    const rows =
      kind === 'customers'
        ? await db.customer.findMany({
            where: { ...dueCustomers(before), ...only },
            select,
            orderBy,
          })
        : kind === 'leads'
          ? await db.lead.findMany({ where: { ...dueLeads(before), ...only }, select, orderBy })
          : kind === 'applicants'
            ? await db.agentApplication.findMany({
                where: { ...dueApplicants(before), ...only },
                select,
                orderBy,
              })
            : kind === 'agreements'
              ? await db.storedFile.findMany({
                  where: { ...dueFiles(before, toDate(today)), ...only },
                  select,
                  orderBy,
                })
              : kind === 'imports'
                ? await db.import.findMany({
                    where: { ...dueImports(before), ...only },
                    select,
                    orderBy,
                  })
                : await db.reconciliationImport.findMany({
                    where: { ...dueStatements(before), ...only },
                    select,
                    orderBy,
                  });
    return rows.map((row) => row.id);
  }

  private async listDue(
    kind: RetentionKind,
    cutoff: IsoDate,
    today: IsoDate,
    after: [string, string] | null,
    take: number,
  ): Promise<DueRow[]> {
    const before = toDate(cutoff);
    const page = <K extends 'updatedAt' | 'createdAt'>(column: K) => ({
      where: after
        ? {
            OR: [
              { [column]: { gt: new Date(after[0]) } },
              { [column]: new Date(after[0]), id: { gt: after[1] } },
            ],
          }
        : {},
      orderBy: [{ [column]: 'asc' as const }, { id: 'asc' as const }],
      take,
    });
    switch (kind) {
      case 'customers': {
        const { where, ...rest } = page('updatedAt');
        const rows = await this.prisma.customer.findMany({
          where: { AND: [dueCustomers(before), where] },
          select: { id: true, firstName: true, lastName: true, legalName: true, updatedAt: true },
          ...rest,
        });
        return rows.map((row) => ({ id: row.id, label: customerName(row), at: row.updatedAt }));
      }
      case 'leads': {
        const { where, ...rest } = page('updatedAt');
        const rows = await this.prisma.lead.findMany({
          where: { AND: [dueLeads(before), where] },
          select: { id: true, name: true, updatedAt: true },
          ...rest,
        });
        return rows.map((row) => ({ id: row.id, label: row.name, at: row.updatedAt }));
      }
      case 'applicants': {
        const { where, ...rest } = page('updatedAt');
        const rows = await this.prisma.agentApplication.findMany({
          where: { AND: [dueApplicants(before), where] },
          select: { id: true, name: true, updatedAt: true },
          ...rest,
        });
        return rows.map((row) => ({ id: row.id, label: row.name, at: row.updatedAt }));
      }
      case 'agreements': {
        const { where, ...rest } = page('createdAt');
        const rows = await this.prisma.storedFile.findMany({
          where: { AND: [dueFiles(before, toDate(today)), where] },
          select: { id: true, originalName: true, createdAt: true },
          ...rest,
        });
        return rows.map((row) => ({ id: row.id, label: row.originalName, at: row.createdAt }));
      }
      case 'imports': {
        const { where, ...rest } = page('createdAt');
        const rows = await this.prisma.import.findMany({
          where: { AND: [dueImports(before), where] },
          select: { id: true, fileName: true, createdAt: true },
          ...rest,
        });
        return rows.map((row) => ({ id: row.id, label: row.fileName, at: row.createdAt }));
      }
      case 'statements': {
        const { where, ...rest } = page('createdAt');
        const rows = await this.prisma.reconciliationImport.findMany({
          where: { AND: [dueStatements(before), where] },
          select: { id: true, createdAt: true, file: { select: { originalName: true } } },
          ...rest,
        });
        return rows.map((row) => ({
          id: row.id,
          label: row.file.originalName,
          at: row.createdAt,
        }));
      }
    }
  }
}

const OPEN_EXCEPTION = {
  status: { in: ['open', 'in_progress'] as ('open' | 'in_progress')[] },
  deletedAt: null,
} satisfies Prisma.OrderExceptionWhereInput;

/**
 * An order whose customer data is no longer needed: over (cancelled or disconnected) with its
 * commission settled, or deleted; and in both cases with no exception still open.
 */
const orderSettled = {
  exceptions: { none: OPEN_EXCEPTION },
  OR: [
    { deletedAt: { not: null } },
    {
      serviceStatus: { in: [...ENDED_SERVICE_STAGES] },
      commissionStatus: { in: [...SETTLED_COMMISSION_STATES] },
    },
  ],
} satisfies Prisma.OrderWhereInput;

/**
 * Every order is settled (see orderSettled), and nothing about the customer or its orders changed
 * since the cutoff. An order's last change is never before it ended, so this never purges early.
 */
const dueCustomers = (before: Date): Prisma.CustomerWhereInput => ({
  purgedAt: null,
  updatedAt: { lt: before },
  orders: { every: { updatedAt: { lt: before }, ...orderSettled } },
});

const dueLeads = (before: Date): Prisma.LeadWhereInput => ({
  purgedAt: null,
  convertedOrderId: null,
  updatedAt: { lt: before },
});

const dueApplicants = (before: Date): Prisma.AgentApplicationWhereInput => ({
  purgedAt: null,
  status: { not: 'accepted' },
  updatedAt: { lt: before },
});

/**
 * Uploaded files past their period whose order, if any, is settled: the agreement of an order still
 * running or still owed commission is the evidence for it. Also uploads never confirmed into an
 * order once their own review period (AGREEMENT_RETENTION_DAYS, kept as purge_after) is over.
 * Files of orders that stay are purged with their customer.
 */
const dueFiles = (before: Date, today: Date): Prisma.StoredFileWhereInput => ({
  purgedAt: null,
  // A statement's file goes with the statement, on its own period.
  reconciliationImports: { none: {} },
  OR: [
    {
      createdAt: { lt: before },
      OR: [{ orderId: null }, { order: { is: orderSettled } }],
      agreementItems: { every: { OR: [{ orderId: null }, { order: { is: orderSettled } }] } },
    },
    {
      orderId: null,
      agreementItems: {
        some: {},
        every: { status: { not: 'confirmed' }, orderId: null, purgeAfter: { lt: today } },
      },
    },
  ],
});

const dueImports = (before: Date): Prisma.ImportWhereInput => ({
  purgedAt: null,
  createdAt: { lt: before },
});

/** By upload date; a deleted statement still holds personal data, so it is purged too. */
const dueStatements = (before: Date): Prisma.ReconciliationImportWhereInput => ({
  purgedAt: null,
  createdAt: { lt: before },
});

const entityOf = (kind: RetentionKind): string =>
  ({
    customers: 'customer',
    leads: 'lead',
    applicants: 'agent_application',
    agreements: 'stored_file',
    imports: 'import',
    statements: 'reconciliation_import',
  })[kind];

const LOCKED_TABLES: Readonly<Record<RetentionKind, LockedTable>> = {
  customers: 'customers',
  leads: 'leads',
  applicants: 'agent_applications',
  agreements: 'stored_files',
  imports: 'imports',
  statements: 'reconciliation_imports',
};

/**
 * Holds the records a purge takes before it checks them again, so a write to one of them either
 * finishes first and is seen, or waits for the purge. Writers that must not touch a purged
 * record take a share lock on it (order-writer refusePurgedCustomer).
 */
const lockForPurge = (tx: Tx, kind: RetentionKind, ids: string[]): Promise<void> =>
  lockRows(tx, LOCKED_TABLES[kind], ids, 'update');
