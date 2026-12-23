import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import {
  DEFAULT_PROVIDER,
  MAX_STATEMENT_BYTES,
  STATEMENT_HIGHLIGHTS,
  STATEMENT_REVIEW_REASONS,
} from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import {
  COMMISSION_TRANSITIONS,
  findHeaderRow,
  hasVariance,
  isSummaryRow,
  normalizePhone,
  parseStatementAmount,
  planForOrder,
  statementIdentifier,
  statementOutcome,
  suggestMapping,
  type BusinessPolicy,
  type CommissionStatus,
  type IsoDate,
  type StatementLine,
  type StatementMapping,
} from '@crm/domain';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sha256 } from '../auth/crypto.js';
import { can, type Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { customerName, toDate, toIsoDate } from '../common/format.js';
import { decodeCursor, encodeCursor } from '../common/paging.js';
import { PolicyService } from '../common/policy.service.js';
import type { UploadedFile } from '../common/route.js';
import { scopedOrders } from '../common/scope.js';
import { FILE_STORAGE, PRISMA } from '../common/tokens.js';
import { XlsxWriter } from '../common/xlsx.js';
import type { FileStorage } from '../files/storage.js';
import { Reconciler } from '../orders/reconciler.js';
import { setCommission } from '../orders/status-writer.js';
import { readStatement } from './read-statement.js';

type R = typeof api.reconciliation;
type Detail = ResponseOf<R['get']>;
type PlanSummary = NonNullable<Detail['plan']>;
type PlanSection = 'changes' | 'reviews' | 'missing';
type PlanItems = {
  changes: ResponseOf<R['planChanges']>['items'];
  reviews: ResponseOf<R['planReviews']>['items'];
  missing: ResponseOf<R['planMissing']>['items'];
};
type Summary = ResponseOf<R['list']>['items'][number];
type Counts = Detail['counts'];
type RowItem = ResponseOf<R['rows']>['items'][number];
type OrderRef = NonNullable<RowItem['order']>;
type ReviewReason = (typeof STATEMENT_REVIEW_REASONS)[number];
type Highlight = (typeof STATEMENT_HIGHLIGHTS)[number];
type Match = RowItem['match'];
type Db = Prisma.TransactionClient;

const PREVIEW_ROWS = 10;
/** Rows written, or ids sent in one IN list, per statement. */
const CHUNK = 500;
/** Applying a month can touch every order installed in it. */
const APPLY_TIMEOUT_MS = 120_000;
const MAP_TIMEOUT_MS = 60_000;
const EMPTY_COUNTS: Counts = { rows: 0, green: 0, amber: 0, red: 0, ignored: 0 };

const HIGHLIGHT_WHERE: Readonly<Record<Highlight, Prisma.ReconciliationRowWhereInput>> = {
  green: { amountCents: { not: null }, match: { in: ['account', 'order_number'] } },
  amber: { amountCents: { not: null }, match: { in: ['phone', 'manual'] } },
  red: { amountCents: { not: null }, match: 'none' },
  ignored: { amountCents: null },
};

const REVIEW_TEXT: Readonly<Record<ReviewReason, string>> = {
  not_installed: 'Paid, but the order is not installed',
  never_paid: 'Clawed back, but never marked paid',
  cancelled_by_provider: 'Cancelled by the provider',
  zero_no_reason: '$0 with no known reason',
  not_allowed: 'The commission status cannot change this way',
};

const orderSelect = {
  id: true,
  orderNumber: true,
  installDate: true,
  serviceStatus: true,
  commissionStatus: true,
  account: { select: { number: true } },
  customer: { select: { firstName: true, lastName: true, legalName: true } },
} satisfies Prisma.OrderSelect;
type OrderRow = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;

const rowSelect = {
  id: true,
  version: true,
  rowNumber: true,
  cells: true,
  match: true,
  amountCents: true,
  orderId: true,
} satisfies Prisma.ReconciliationRowSelect;
type RowRecord = Prisma.ReconciliationRowGetPayload<{ select: typeof rowSelect }>;

type ImportRecord = Prisma.ReconciliationImportGetPayload<{
  include: { file: { select: { originalName: true } } };
}>;

/** What applying does, by order id only: kept on the import once applied, free of personal data. */
interface PlanIds {
  changes: {
    orderId: string;
    to: CommissionStatus;
    netCents: number;
    expectedCents: number | null;
    variance: boolean;
  }[];
  reviews: { orderId: string; reason: ReviewReason; netCents: number }[];
  unchanged: number;
  missing: { orderId: string; willMarkMissing: boolean }[];
  zeroLines: number;
}

const EMPTY_PLAN: PlanIds = { changes: [], reviews: [], unchanged: 0, missing: [], zeroLines: 0 };

const monthDate = (month: string): Date => toDate(`${month}-01` as IsoDate);
const monthOf = (date: Date): string => toIsoDate(date).slice(0, 7);
const nextMonth = (month: string): Date => {
  const date = monthDate(month);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date;
};
const cellsOf = (value: Prisma.JsonValue): string[] =>
  Array.isArray(value) ? value.map((cell) => (typeof cell === 'string' ? cell : '')) : [];
const mappingOf = (value: Prisma.JsonValue | null): StatementMapping | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as StatementMapping) : null;
const countsOf = (value: Prisma.JsonValue | null): Counts =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? { ...EMPTY_COUNTS, ...(value as Partial<Counts>) }
    : EMPTY_COUNTS;
const cell = (row: readonly string[], column: number | undefined): string =>
  column === undefined ? '' : (row[column] ?? '');
const cents = (value: bigint | null): number | null => (value === null ? null : Number(value));
/** Rows below the header row: the table itself. */
const dataRows = (id: string, headerRow: number): Prisma.ReconciliationRowWhereInput => ({
  importId: id,
  deletedAt: null,
  rowNumber: { gt: headerRow + 1 },
});
const chunks = <T>(items: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, index) =>
    items.slice(index * CHUNK, (index + 1) * CHUNK),
  );

function highlightOf(match: Match, amountCents: number | null): Highlight {
  if (amountCents === null) return 'ignored';
  if (match === 'account' || match === 'order_number') return 'green';
  if (match === 'phone' || match === 'manual') return 'amber';
  return 'red';
}

/** The statement may only take a step the commission state machine allows directly. */
const canStep = (from: CommissionStatus, to: CommissionStatus): boolean =>
  COMMISSION_TRANSITIONS[from].includes(to);

function summarize(plan: PlanIds): PlanSummary {
  const paid = plan.changes.filter((change) => change.to === 'paid').length;
  return {
    paid,
    clawedBack: plan.changes.length - paid,
    variances: plan.changes.filter((change) => change.variance).length,
    reviews: plan.reviews.length,
    unchanged: plan.unchanged,
    missing: plan.missing.length,
    markMissing: plan.missing.filter((item) => item.willMarkMissing).length,
    zeroLines: plan.zeroLines,
  };
}

/** A purged statement keeps its amounts and matches but can no longer be worked on. */
function refusePurged(statement: { purgedAt: Date | null }): void {
  if (statement.purgedAt) throw new ApiError('already_purged');
}

function toRef(order: OrderRow): OrderRef {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    accountNumber: order.account?.number ?? null,
    customerName: customerName(order.customer),
    installDate: order.installDate ? toIsoDate(order.installDate) : null,
    serviceStatus: order.serviceStatus,
    commissionStatus: order.commissionStatus,
  };
}

function toRowItem(row: RowRecord, orders: Map<string, OrderRow>): RowItem {
  const order = row.orderId ? orders.get(row.orderId) : undefined;
  const amountCents = cents(row.amountCents);
  return {
    id: row.id,
    version: row.version,
    rowNumber: row.rowNumber,
    cells: cellsOf(row.cells),
    match: row.match,
    highlight: highlightOf(row.match, amountCents),
    amountCents,
    order: order ? toRef(order) : null,
  };
}

/** Commission statement reconciliation (spec §8, ADR 0015). */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    @Inject(PolicyService) private readonly policies: PolicyService,
    @Inject(Reconciler) private readonly reconciler: Reconciler,
  ) {}

  async upload(
    { month, sender, provider }: RequestOf<R['upload']>['query'],
    file: UploadedFile,
    actor: Actor,
  ): Promise<Detail> {
    if (file.content.length > MAX_STATEMENT_BYTES) throw new ApiError('file_too_large');
    const hash = sha256(file.content);
    const earlier = await this.prisma.reconciliationImport.findFirst({
      where: { sender, provider, month: monthDate(month), deletedAt: null, file: { sha256: hash } },
      select: { id: true },
    });
    if (earlier) throw new ApiError('import_already_uploaded');
    const sheet = await readStatement(file.content);
    const headerRow = findHeaderRow(sheet.rows);
    const rows = sheet.rows.flatMap((cells, index) =>
      cells.some((value) => value !== '') ? [{ rowNumber: index + 1, cells }] : [],
    );
    // Stored before the rows; when the rows fail, the file is removed again.
    const storageKey = await this.storage.put(file.content, sheet.kind);
    try {
      const id = await this.prisma.$transaction(
        async (tx) => {
          const stored = await tx.storedFile.create({
            data: {
              sha256: hash,
              byteSize: file.content.length,
              mimeType:
                sheet.kind === 'xlsx'
                  ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                  : 'text/csv',
              originalName: file.name.slice(0, 500) || `statement.${sheet.kind}`,
              storageKey,
              createdById: actor.userId,
            },
            select: { id: true },
          });
          const counts: Counts = {
            ...EMPTY_COUNTS,
            rows: rows.filter((row) => row.rowNumber > headerRow + 1).length,
          };
          const created = await tx.reconciliationImport.create({
            data: {
              sender,
              provider,
              month: monthDate(month),
              fileId: stored.id,
              headerRow,
              counts,
              createdById: actor.userId,
            },
            select: { id: true },
          });
          for (const part of chunks(rows)) {
            await tx.reconciliationRow.createMany({
              data: part.map((row) => ({
                ...row,
                importId: created.id,
                createdById: actor.userId,
              })),
            });
          }
          await audit(tx, actor, 'statement.uploaded', 'reconciliation_import', created.id, {
            sender,
            provider,
            month,
            rows: rows.length,
            bytes: file.content.length,
          });
          return created.id;
        },
        { timeout: MAP_TIMEOUT_MS },
      );
      return await this.get(id);
    } catch (error) {
      await this.storage.remove(storageKey).catch((removeError: unknown) => {
        this.logger.error(
          `Could not remove the stored file ${storageKey} of a failed statement upload`,
          removeError instanceof Error ? removeError.stack : removeError,
        );
      });
      throw error;
    }
  }

  async list({
    cursor,
    limit,
    month,
  }: RequestOf<R['list']>['query']): Promise<ResponseOf<R['list']>> {
    const rows = await this.prisma.reconciliationImport.findMany({
      where: {
        deletedAt: null,
        ...(month && { month: monthDate(month) }),
        ...(cursor && { id: { lt: decodeCursor(cursor)[1] } }),
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
      include: { file: { select: { originalName: true } } },
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => this.summary(row)),
      nextCursor: rows.length > limit && last ? encodeCursor('', last.id) : null,
    };
  }

  async get(id: string, db: Db = this.prisma): Promise<Detail> {
    const row = await this.load(db, id);
    const headerRow = row.headerRow ?? 0;
    const sheetRows = await db.reconciliationRow.findMany({
      where: {
        importId: id,
        deletedAt: null,
        rowNumber: { gte: headerRow + 1, lte: headerRow + 1 + PREVIEW_ROWS },
      },
      orderBy: { rowNumber: 'asc' },
      select: { rowNumber: true, cells: true },
    });
    const header = cellsOf(sheetRows.find((r) => r.rowNumber === headerRow + 1)?.cells ?? []);
    const mapping = mappingOf(row.columns);
    const saved = await db.reconciliationMapping.findFirst({
      where: { sender: row.sender, deletedAt: null },
      select: { columns: true },
    });
    const planIds = await this.currentPlan(db, row);
    return {
      ...this.summary(row),
      headerRow,
      header,
      preview: sheetRows.filter((r) => r.rowNumber > headerRow + 1).map((r) => cellsOf(r.cells)),
      mapping,
      suggestedMapping: mappingOf(saved?.columns ?? null) ?? suggestMapping(header),
      plan: planIds && summarize(planIds),
    };
  }

  /** One part of the plan, a page at a time, ordered by order id. */
  async planList<S extends PlanSection>(
    id: string,
    section: S,
    { cursor, limit }: RequestOf<R['planChanges']>['query'],
  ): Promise<{ items: PlanItems[S]; nextCursor: string | null }> {
    const row = await this.load(this.prisma, id);
    const planIds = await this.currentPlan(this.prisma, row);
    if (!planIds) throw new ApiError('statement_not_mapped');
    const after = cursor ? decodeCursor(cursor)[1] : '';
    const all = planIds[section] as PlanIds[S];
    const sorted = [...all]
      .sort((a, b) => (a.orderId < b.orderId ? -1 : a.orderId > b.orderId ? 1 : 0))
      .filter((item) => item.orderId > after);
    const pageIds = sorted.slice(0, limit);
    const hydrated = await this.hydrate(this.prisma, {
      ...EMPTY_PLAN,
      [section]: pageIds,
    } as PlanIds);
    const last = pageIds.at(-1);
    return {
      items: hydrated[section] as PlanItems[S],
      nextCursor: sorted.length > limit && last ? encodeCursor('', last.orderId) : null,
    };
  }

  /** Every provider an order is booked with, and the default one. */
  async providers(): Promise<ResponseOf<R['providers']>> {
    const rows = await this.prisma.order.groupBy({
      by: ['provider'],
      where: { deletedAt: null },
    });
    const names = new Set([DEFAULT_PROVIDER, ...rows.map((row) => row.provider)]);
    return { items: [...names].sort() };
  }

  async setMapping(
    id: string,
    { headerRow, mapping }: RequestOf<R['setMapping']>['body'],
    version: number,
    actor: Actor,
  ): Promise<Detail> {
    return this.prisma.$transaction(
      async (tx) => {
        const row = await this.load(tx, id);
        refusePurged(row);
        if (row.status === 'applied') throw new ApiError('statement_applied');
        const { count } = await tx.reconciliationImport.updateMany({
          where: { id, version, status: { not: 'applied' }, deletedAt: null, purgedAt: null },
          data: { columns: mapping, headerRow, status: 'previewed', version: { increment: 1 } },
        });
        if (count === 0) throw new ApiError('version_conflict');
        await tx.reconciliationMapping.upsert({
          where: { sender: row.sender },
          create: { sender: row.sender, columns: mapping, headerRow, createdById: actor.userId },
          update: { columns: mapping, headerRow, deletedAt: null, version: { increment: 1 } },
        });
        const { config } = (await this.policies.current(tx)).policy;
        await this.readAmounts(tx, id, headerRow, mapping);
        await this.matchRows(tx, row, headerRow, mapping, config);
        await this.refreshCounts(tx, id, headerRow);
        await audit(tx, actor, 'statement.mapped', 'reconciliation_import', id, {
          headerRow,
          mapping,
        });
        return this.get(id, tx);
      },
      { timeout: MAP_TIMEOUT_MS },
    );
  }

  async rows(
    id: string,
    { cursor, limit, highlight }: RequestOf<R['rows']>['query'],
  ): Promise<ResponseOf<R['rows']>> {
    const statement = await this.load(this.prisma, id);
    if (!mappingOf(statement.columns)) throw new ApiError('statement_not_mapped');
    const after = cursor ? Number(decodeCursor(cursor)[0]) : 0;
    const rows = await this.prisma.reconciliationRow.findMany({
      where: {
        AND: [
          dataRows(id, statement.headerRow ?? 0),
          { rowNumber: { gt: after } },
          highlight ? HIGHLIGHT_WHERE[highlight] : {},
        ],
      },
      orderBy: { rowNumber: 'asc' },
      take: limit + 1,
      select: rowSelect,
    });
    const page = rows.slice(0, limit);
    const orders = await this.ordersById(
      this.prisma,
      page.flatMap((row) => (row.orderId ? [row.orderId] : [])),
    );
    const last = page.at(-1);
    return {
      items: page.map((row) => toRowItem(row, orders)),
      nextCursor:
        rows.length > limit && last ? encodeCursor(String(last.rowNumber), last.id) : null,
    };
  }

  async matchRow(
    id: string,
    rowId: string,
    orderId: string | null,
    version: number,
    actor: Actor,
  ): Promise<RowItem> {
    return this.prisma.$transaction(async (tx) => {
      const statement = await this.load(tx, id);
      refusePurged(statement);
      if (!mappingOf(statement.columns)) throw new ApiError('statement_not_mapped');
      // Moving the import's version makes an apply confirmed before this change refuse.
      const { count: open } = await tx.reconciliationImport.updateMany({
        where: { id, status: { not: 'applied' }, deletedAt: null, purgedAt: null },
        data: { version: { increment: 1 } },
      });
      if (open === 0) {
        refusePurged(await this.load(tx, id));
        throw new ApiError('statement_applied');
      }
      const headerRow = statement.headerRow ?? 0;
      const row = await tx.reconciliationRow.findFirst({
        where: { ...dataRows(id, headerRow), id: rowId },
        select: { id: true },
      });
      if (!row) throw new ApiError('not_found');
      if (orderId) {
        const order = await tx.order.findFirst({
          where: { AND: [scopedOrders(actor), { id: orderId, deletedAt: null }] },
          select: { id: true },
        });
        if (!order) throw new ApiError('invalid_reference', 'The order does not exist.');
      }
      const { count } = await tx.reconciliationRow.updateMany({
        where: { id: rowId, version },
        data: { orderId, match: orderId ? 'manual' : 'none', version: { increment: 1 } },
      });
      if (count === 0) throw new ApiError('version_conflict');
      await this.refreshCounts(tx, id, headerRow);
      await audit(tx, actor, 'statement.row_matched', 'reconciliation_import', id, {
        rowId,
        orderId,
      });
      const updated = await tx.reconciliationRow.findUniqueOrThrow({
        where: { id: rowId },
        select: rowSelect,
      });
      return toRowItem(updated, await this.ordersById(tx, orderId ? [orderId] : []));
    });
  }

  async apply(id: string, version: number, actor: Actor): Promise<Summary> {
    const earlier = await this.load(this.prisma, id);
    // A retry of an apply that went through answers with its result.
    if (earlier.status === 'applied') return this.summary(earlier);
    return this.prisma.$transaction(
      async (tx) => {
        const row = await this.load(tx, id);
        refusePurged(row);
        const mapping = mappingOf(row.columns);
        if (!mapping) throw new ApiError('statement_not_mapped');
        const { count } = await tx.reconciliationImport.updateMany({
          where: { id, version, status: 'previewed', deletedAt: null, purgedAt: null },
          data: { version: { increment: 1 } },
        });
        if (count === 0) throw new ApiError('version_conflict');
        const { policy, today } = await this.policies.current(tx);
        const month = monthOf(row.month);
        const plan = await this.plan(tx, row, mapping, policy.config);
        const targets = [
          ...plan.changes.map((change) => ({
            orderId: change.orderId,
            to: change.to,
            amountCents: change.netCents,
          })),
          ...plan.missing
            .filter((item) => item.willMarkMissing)
            .map((item) => ({ orderId: item.orderId, to: 'missing' as const, amountCents: null })),
        ];
        const orders = new Map<
          string,
          { id: string; version: number; commissionStatus: CommissionStatus }
        >();
        for (const part of chunks(targets.map((target) => target.orderId))) {
          const found = await tx.order.findMany({
            where: { id: { in: part }, deletedAt: null },
            select: { id: true, version: true, commissionStatus: true },
          });
          for (const order of found) orders.set(order.id, order);
        }
        for (const target of targets) {
          const order = orders.get(target.orderId);
          // The plan was read in this transaction, so a refusal here means a concurrent change.
          if (!order || !canStep(order.commissionStatus, target.to)) {
            throw new ApiError('version_conflict');
          }
          await setCommission(tx, order, target.to, {
            actorId: actor.userId,
            policyVersion: policy.version,
            origin: 'import',
            occurredAt: new Date(),
            reason: `Commission statement from ${row.sender} for ${month}`,
            idempotencyKey: `reconciliation:${id}:${order.id}:${target.to}`,
            amountCents: target.amountCents,
            payPeriod: month,
            reference: `reconciliation:${id}`,
            notify: false,
          });
        }
        await this.reconciler.checkOrders(
          tx,
          targets.map((target) => target.orderId),
          policy,
          today,
        );
        await tx.reconciliationImport.update({
          where: { id },
          data: {
            status: 'applied',
            appliedAt: new Date(),
            appliedById: actor.userId,
            result: plan as unknown as Prisma.InputJsonValue,
          },
        });
        await audit(tx, actor, 'statement.applied', 'reconciliation_import', id, {
          changed: plan.changes.length,
          markedMissing: targets.length - plan.changes.length,
          reviews: plan.reviews.length,
        });
        return this.summary(await this.load(tx, id));
      },
      { timeout: APPLY_TIMEOUT_MS },
    );
  }

  async missingReport(id: string, actor: Actor): Promise<Buffer> {
    if (!can(actor, 'reports.export')) throw new ApiError('forbidden');
    const statement = await this.load(this.prisma, id);
    const mapping = mappingOf(statement.columns);
    const planIds = await this.currentPlan(this.prisma, statement);
    if (!mapping || !planIds) throw new ApiError('statement_not_mapped');
    const plan = await this.hydrate(this.prisma, planIds);
    const headerRow = statement.headerRow ?? 0;
    const orderColumns = [
      { header: 'Order number', kind: 'text' },
      { header: 'Account', kind: 'text' },
      { header: 'Customer', kind: 'text' },
      { header: 'Install date', kind: 'date' },
      { header: 'Commission', kind: 'text' },
    ] as const;
    const refCells = (ref: OrderRef) => [
      ref.orderNumber,
      ref.accountNumber,
      ref.customerName,
      ref.installDate,
      ref.commissionStatus,
    ];
    const workbook = new XlsxWriter('Missing sales', orderColumns);
    for (const item of plan.missing) workbook.add(refCells(item.order));

    workbook.addSheet('$0 lines', [
      { header: 'Row', kind: 'number' },
      { header: 'Account or order', kind: 'text' },
      { header: 'Name', kind: 'text' },
      { header: 'Memo', kind: 'text' },
      { header: 'Matched order', kind: 'text' },
    ]);
    const zero = await this.prisma.reconciliationRow.findMany({
      where: { ...dataRows(id, headerRow), amountCents: 0 },
      orderBy: { rowNumber: 'asc' },
      select: rowSelect,
    });
    const zeroOrders = await this.ordersById(
      this.prisma,
      zero.flatMap((row) => (row.orderId ? [row.orderId] : [])),
    );
    for (const row of zero) {
      const cells = cellsOf(row.cells);
      const matched = row.orderId ? zeroOrders.get(row.orderId) : undefined;
      workbook.add([
        row.rowNumber,
        cell(cells, mapping.account) || cell(cells, mapping.orderNumber),
        cell(cells, mapping.name),
        cell(cells, mapping.memo),
        matched ? (matched.orderNumber ?? matched.account?.number ?? matched.id) : null,
      ]);
    }

    workbook.addSheet('Review', [
      ...orderColumns,
      { header: 'Reason', kind: 'text' },
      { header: 'Statement total', kind: 'money' },
    ]);
    for (const item of plan.reviews) {
      workbook.add([...refCells(item.order), REVIEW_TEXT[item.reason], item.netCents / 100]);
    }
    const file = await workbook.finish();
    await audit(this.prisma, actor, 'statement.report_exported', 'reconciliation_import', id, {
      missing: plan.missing.length,
      zeroLines: zero.length,
      reviews: plan.reviews.length,
    });
    return file;
  }

  private async load(db: Db, id: string): Promise<ImportRecord> {
    const row = await db.reconciliationImport.findFirst({
      where: { id, deletedAt: null },
      include: { file: { select: { originalName: true } } },
    });
    if (!row) throw new ApiError('not_found');
    return row;
  }

  private summary(row: ImportRecord): Summary {
    return {
      id: row.id,
      version: row.version,
      sender: row.sender,
      provider: row.provider,
      month: monthOf(row.month),
      fileName: row.file.originalName,
      status: row.status,
      counts: countsOf(row.counts),
      createdAt: row.createdAt.toISOString(),
      appliedAt: row.appliedAt?.toISOString() ?? null,
      purgedAt: row.purgedAt?.toISOString() ?? null,
    };
  }

  /** Reads the amount column of every row into cents; rows above the table have none. */
  private async readAmounts(
    tx: Db,
    id: string,
    headerRow: number,
    mapping: StatementMapping,
  ): Promise<void> {
    await tx.reconciliationRow.updateMany({ where: { importId: id }, data: { amountCents: null } });
    const rows = await tx.reconciliationRow.findMany({
      where: dataRows(id, headerRow),
      select: { id: true, cells: true },
    });
    const byAmount = new Map<number, string[]>();
    for (const row of rows) {
      const cells = cellsOf(row.cells);
      // A totals line repeats the lines above it; read as a payment it would pay nobody.
      if (isSummaryRow(cells, mapping)) continue;
      const amount = parseStatementAmount(cell(cells, mapping.amount));
      if (amount !== null) byAmount.set(amount, [...(byAmount.get(amount) ?? []), row.id]);
    }
    // One statement per distinct amount: statements repeat the same few rates.
    for (const [amount, ids] of byAmount) {
      for (const part of chunks(ids)) {
        await tx.reconciliationRow.updateMany({
          where: { id: { in: part } },
          data: { amountCents: BigInt(amount) },
        });
      }
    }
  }

  private async refreshCounts(tx: Db, id: string, headerRow: number): Promise<void> {
    const where = dataRows(id, headerRow);
    const [grouped, ignored] = await Promise.all([
      tx.reconciliationRow.groupBy({
        by: ['match'],
        where: { ...where, amountCents: { not: null } },
        _count: { _all: true },
      }),
      tx.reconciliationRow.count({ where: { ...where, amountCents: null } }),
    ]);
    const counts: Counts = { ...EMPTY_COUNTS, ignored };
    for (const group of grouped) counts[highlightOf(group.match, 0)] += group._count._all;
    counts.rows = counts.green + counts.amber + counts.red + counts.ignored;
    await tx.reconciliationImport.update({ where: { id }, data: { counts } });
  }

  /**
   * Matches every row not matched by hand: account number, then order number, then phone, among
   * the statement provider's orders. When several orders fit, the one installed in the statement
   * month wins; otherwise nobody guesses.
   */
  private async matchRows(
    tx: Db,
    statement: ImportRecord,
    headerRow: number,
    mapping: StatementMapping,
    policy: BusinessPolicy,
  ): Promise<void> {
    const { id, provider } = statement;
    await tx.reconciliationRow.updateMany({
      where: { importId: id, match: { not: 'manual' } },
      data: { match: 'none', orderId: null, version: { increment: 1 } },
    });
    const rows = await tx.reconciliationRow.findMany({
      where: { ...dataRows(id, headerRow), match: { not: 'manual' } },
      select: { id: true, cells: true },
    });
    const keys = rows.map((row) => {
      const cells = cellsOf(row.cells);
      const found = [
        statementIdentifier(cell(cells, mapping.account), policy, 'account'),
        statementIdentifier(cell(cells, mapping.orderNumber), policy, 'orderNumber'),
      ];
      const phone = normalizePhone(cell(cells, mapping.phone));
      return {
        rowId: row.id,
        account: found.find((value) => value?.kind === 'account')?.number ?? null,
        orderNumber: found.find((value) => value?.kind === 'order_number')?.number ?? null,
        phone: phone.ok ? phone.value : null,
      };
    });
    const unique = (values: (string | null)[]) => [
      ...new Set(values.filter((value): value is string => value !== null)),
    ];
    const base = { deletedAt: null, provider } as const;
    const candidate = { id: true, installDate: true } as const;
    const [byAccount, byNumber, byPhone] = await Promise.all([
      tx.order.findMany({
        where: {
          ...base,
          account: { provider, number: { in: unique(keys.map((k) => k.account)) } },
        },
        select: { ...candidate, account: { select: { number: true } } },
      }),
      tx.order.findMany({
        where: { ...base, orderNumber: { in: unique(keys.map((k) => k.orderNumber)) } },
        select: { ...candidate, orderNumber: true },
      }),
      tx.order.findMany({
        where: { ...base, customer: { phone: { in: unique(keys.map((k) => k.phone)) } } },
        select: { ...candidate, customer: { select: { phone: true } } },
      }),
    ]);
    const groupBy = <T extends { id: string; installDate: Date | null }>(
      orders: T[],
      key: (order: T) => string | null,
    ) => {
      const map = new Map<string, T[]>();
      for (const order of orders) {
        const value = key(order);
        if (value) map.set(value, [...(map.get(value) ?? []), order]);
      }
      return map;
    };
    const accounts = groupBy(byAccount, (order) => order.account?.number ?? null);
    const numbers = groupBy(byNumber, (order) => order.orderNumber);
    const phones = groupBy(byPhone, (order) => order.customer.phone);
    const month = monthOf(statement.month);
    const from = monthDate(month);
    const until = nextMonth(month);
    const pick = (orders: { id: string; installDate: Date | null }[] | undefined) => {
      if (!orders || orders.length === 0) return null;
      if (orders.length === 1) return orders[0]?.id ?? null;
      const inMonth = orders.filter(
        (order) => order.installDate && order.installDate >= from && order.installDate < until,
      );
      return inMonth.length === 1 ? (inMonth[0]?.id ?? null) : null;
    };
    const matches = new Map<string, string[]>();
    for (const key of keys) {
      const found: [Match, string | null][] = [
        ['account', key.account ? pick(accounts.get(key.account)) : null],
        ['order_number', key.orderNumber ? pick(numbers.get(key.orderNumber)) : null],
        ['phone', key.phone ? pick(phones.get(key.phone)) : null],
      ];
      const hit = found.find(([, orderId]) => orderId !== null);
      if (!hit) continue;
      const bucket = `${hit[0]}|${hit[1]}`;
      matches.set(bucket, [...(matches.get(bucket) ?? []), key.rowId]);
    }
    for (const [bucket, ids] of matches) {
      const [match, orderId] = bucket.split('|') as [Match, string];
      await tx.reconciliationRow.updateMany({
        where: { id: { in: ids } },
        data: { match, orderId, version: { increment: 1 } },
      });
    }
  }

  /** What applying did, once applied; otherwise what it would do now. Null until mapped. */
  private async currentPlan(db: Db, statement: ImportRecord): Promise<PlanIds | null> {
    if (statement.status === 'applied') return statement.result as unknown as PlanIds;
    // Its memos are blanked, so a plan worked out now would not be the statement's.
    if (statement.purgedAt) return null;
    const mapping = mappingOf(statement.columns);
    if (!mapping) return null;
    const { config } = (await this.policies.current(db)).policy;
    return this.plan(db, statement, mapping, config);
  }

  /** What applying would do now. The rules are in the domain; this gathers the orders. */
  private async plan(
    db: Db,
    statement: ImportRecord,
    mapping: StatementMapping,
    policy: BusinessPolicy,
  ): Promise<PlanIds> {
    const headerRow = statement.headerRow ?? 0;
    const month = monthOf(statement.month);
    const [matchedRows, zeroLines] = await Promise.all([
      db.reconciliationRow.findMany({
        where: { ...dataRows(statement.id, headerRow), orderId: { not: null } },
        select: { orderId: true, amountCents: true, cells: true },
      }),
      db.reconciliationRow.count({
        where: { ...dataRows(statement.id, headerRow), amountCents: 0 },
      }),
    ]);
    const lines = new Map<string, StatementLine[]>();
    for (const row of matchedRows) {
      if (!row.orderId || row.amountCents === null) continue;
      const line = {
        amountCents: Number(row.amountCents),
        memo: cell(cellsOf(row.cells), mapping.memo),
      };
      lines.set(row.orderId, [...(lines.get(row.orderId) ?? []), line]);
    }
    const matchedIds = [...lines.keys()];
    const [matched, installed, expected] = await Promise.all([
      db.order.findMany({
        where: { id: { in: matchedIds }, deletedAt: null },
        select: { id: true, serviceStatus: true, commissionStatus: true },
      }),
      // Any row of any statement of the month for the provider names the order, with or
      // without an amount, so it is not missing.
      db.order.findMany({
        where: {
          deletedAt: null,
          provider: statement.provider,
          serviceStatus: { in: ['installed', 'disconnected'] },
          installDate: { gte: monthDate(month), lt: nextMonth(month) },
          statementRows: {
            none: {
              deletedAt: null,
              import: { month: statement.month, provider: statement.provider, deletedAt: null },
            },
          },
        },
        orderBy: { installDate: 'asc' },
        select: { id: true, commissionStatus: true },
      }),
      db.commissionLine.groupBy({
        by: ['orderId'],
        where: { orderId: { in: matchedIds }, layer: 'dealer' },
        _sum: { amountCents: true },
      }),
    ]);
    const expectedById = new Map(expected.map((row) => [row.orderId, row._sum.amountCents]));
    const plan: PlanIds = { changes: [], reviews: [], unchanged: 0, missing: [], zeroLines };
    for (const order of matched) {
      const orderLines = lines.get(order.id) ?? [];
      const netCents = orderLines.reduce((sum, line) => sum + line.amountCents, 0);
      const step = planForOrder(statementOutcome(orderLines, policy), order, canStep);
      if (step.kind === 'none') plan.unchanged += 1;
      else if (step.kind === 'review') {
        plan.reviews.push({ orderId: order.id, reason: step.reason, netCents });
      } else {
        const expectedCents = cents(expectedById.get(order.id) ?? null);
        plan.changes.push({
          orderId: order.id,
          to: step.to,
          netCents,
          expectedCents,
          variance: step.to === 'paid' && hasVariance(netCents, expectedCents, policy),
        });
      }
    }
    plan.missing = installed.map((order) => ({
      orderId: order.id,
      willMarkMissing: canStep(order.commissionStatus, 'missing'),
    }));
    return plan;
  }

  private async ordersById(db: Db, ids: string[]): Promise<Map<string, OrderRow>> {
    const map = new Map<string, OrderRow>();
    for (const part of chunks([...new Set(ids)])) {
      const orders = await db.order.findMany({ where: { id: { in: part } }, select: orderSelect });
      for (const order of orders) map.set(order.id, order);
    }
    return map;
  }

  /** The plan's orders as the lists show them. */
  private async hydrate(db: Db, plan: PlanIds): Promise<PlanItems> {
    const orders = await this.ordersById(db, [
      ...plan.changes.map((item) => item.orderId),
      ...plan.reviews.map((item) => item.orderId),
      ...plan.missing.map((item) => item.orderId),
    ]);
    const withOrder = <T extends { orderId: string }>(items: T[]) =>
      items.flatMap(({ orderId, ...rest }) => {
        const order = orders.get(orderId);
        return order ? [{ order: toRef(order), ...rest }] : [];
      });
    return {
      changes: withOrder(plan.changes),
      reviews: withOrder(plan.reviews),
      missing: withOrder(plan.missing),
    };
  }
}
