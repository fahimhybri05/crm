import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import type { Import, Prisma, PrismaClient } from '@crm/db';
import {
  detectMapping,
  missingColumns,
  type CommissionStatus,
  type ImportIssue,
  type ServiceStatus,
} from '@crm/domain';
import { Controller, Inject } from '@nestjs/common';
import { sha256 } from '../auth/crypto.js';
import { can, SYSTEM_ACTOR, type Actor } from '../common/actor.js';
import { ApiError, invalid, isUniqueViolation } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { toDate, toIsoDate } from '../common/format.js';
import { decodeCursor, encodeCursor, afterId, toPage } from '../common/paging.js';
import { PolicyService } from '../common/policy.service.js';
import { CurrentActor, Input, Route, type UploadedFile } from '../common/route.js';
import { PRISMA } from '../common/tokens.js';
import { loadStatusBook, type StatusBook } from '../orders/status-book.js';
import { setCommission, setService, updateOrder } from '../orders/status-writer.js';
import {
  importOptions,
  readMapping,
  rowResultSchema,
  statsSchema,
  viewImport,
  type ImportView,
} from './import-view.js';
import { ImportReportService } from './import-report.service.js';
import { readCsv } from './read-csv.js';

const { imports } = api;
const INSERT_CHUNK = 500;
const ROLLBACK_MS = 7 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 120_000;
const MAX_CSV_BYTES = 10 * 1024 * 1024;

const monthStart = (month: string): Date => toDate(`${month}-01`);

@Controller()
export class ImportsController {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PolicyService) private readonly policies: PolicyService,
    @Inject(ImportReportService) private readonly reports: ImportReportService,
  ) {}

  @Route(imports.upload)
  async upload(
    @Input() { file, query }: RequestOf<typeof imports.upload> & { file: UploadedFile },
    @CurrentActor() actor: Actor,
  ): Promise<ImportView> {
    if (file.content.length > MAX_CSV_BYTES) throw new ApiError('file_too_large');
    const { headers, rows } = readCsv(file.content);
    const mapping = detectMapping(headers);
    const saleMonth = query.saleMonth ? monthStart(query.saleMonth) : null;
    const createdById = actor.userId;
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const item = await tx.import.create({
            data: {
              fileName: file.name.slice(0, 500),
              fileHash: sha256(file.content),
              mapping,
              saleMonth,
              rowCount: rows.length,
              status:
                missingColumns(mapping, importOptions({ saleMonth })).length > 0
                  ? 'parsed'
                  : 'uploaded',
              createdById,
            },
          });
          for (let start = 0; start < rows.length; start += INSERT_CHUNK) {
            await tx.importRow.createMany({
              data: rows.slice(start, start + INSERT_CHUNK).map((raw, index) => ({
                importId: item.id,
                rowNumber: start + index + 1,
                raw,
                issues: [],
                createdById,
              })),
            });
          }
          await audit(tx, actor, 'import.uploaded', 'import', item.id, {
            rows: rows.length,
            saleMonth: query.saleMonth ?? null,
          });
          return viewImport(item);
        },
        { timeout: TIMEOUT_MS },
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw new ApiError('import_already_uploaded');
      throw error;
    }
  }

  @Route(imports.list)
  async list(
    @Input() { query }: RequestOf<typeof imports.list>,
  ): Promise<ResponseOf<typeof imports.list>> {
    const rows = await this.prisma.import.findMany({
      where: { deletedAt: null, ...afterId(query.cursor) },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
    });
    return toPage(rows, query.limit, viewImport);
  }

  @Route(imports.get)
  async get(@Input() { params }: RequestOf<typeof imports.get>): Promise<ImportView> {
    return viewImport(await this.find(this.prisma, params.id));
  }

  @Route(imports.rows)
  async rows(
    @Input() { params, query }: RequestOf<typeof imports.rows>,
  ): Promise<ResponseOf<typeof imports.rows>> {
    const item = await this.find(this.prisma, params.id);
    const after = query.cursor ? Number(decodeCursor(query.cursor)[0]) : 0;
    if (!Number.isSafeInteger(after)) {
      throw new ApiError('validation_failed', 'The cursor is not valid.');
    }
    const rows = await this.prisma.importRow.findMany({
      where: { importId: item.id, status: query.status, rowNumber: { gt: after } },
      orderBy: { rowNumber: 'asc' },
      take: query.limit + 1,
    });
    const nameColumn = Object.entries(readMapping(item.mapping)).find(([, f]) => f === 'name')?.[0];
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => {
        const result = rowResultSchema.safeParse(row.result).data;
        const raw = row.raw as Record<string, string>;
        return {
          id: row.id,
          rowNumber: row.rowNumber,
          status: row.status,
          action: result?.action ?? null,
          name: (nameColumn && raw[nameColumn]?.trim()) ?? '',
          orderId: result?.orderId ?? null,
          issues: row.issues as unknown as ImportIssue[],
        };
      }),
      nextCursor:
        rows.length > query.limit && last ? encodeCursor(String(last.rowNumber), last.id) : null,
    };
  }

  @Route(imports.setMapping)
  setMapping(
    @Input() { params, body }: RequestOf<typeof imports.setMapping>,
    @CurrentActor() actor: Actor,
  ): Promise<ImportView> {
    const fields = Object.values(body.mapping);
    if (new Set(fields).size !== fields.length) {
      throw invalid('mapping', 'Two columns cannot hold the same field');
    }
    return this.prisma.$transaction(async (tx) => {
      const item = await this.find(tx, params.id);
      if (item.checkpointRow > 0) throw new ApiError('import_not_ready');
      const saleMonth =
        body.saleMonth === undefined
          ? item.saleMonth
          : body.saleMonth === null
            ? null
            : monthStart(body.saleMonth);
      const missing = missingColumns(body.mapping, importOptions({ saleMonth }));
      if (missing.length > 0) throw invalid('mapping', `Missing: ${missing.join(', ')}`);
      const first = await tx.importRow.findFirst({ where: { importId: item.id } });
      const headers = Object.keys((first?.raw ?? {}) as object);
      const unknown = Object.keys(body.mapping).filter((header) => !headers.includes(header));
      if (unknown.length > 0) throw invalid('mapping', `Unknown column: ${unknown.join(', ')}`);
      await this.move(tx, item, ['parsed', 'previewed'], {
        status: 'uploaded',
        mapping: body.mapping,
        saleMonth,
      });
      await audit(tx, actor, 'import.mapped', 'import', item.id, {
        mapping: body.mapping,
        saleMonth: saleMonth && toIsoDate(saleMonth).slice(0, 7),
      });
      return viewImport(await this.find(tx, item.id));
    });
  }

  @Route(imports.commit)
  commit(
    @Input() { params, body }: RequestOf<typeof imports.commit>,
    @CurrentActor() actor: Actor,
  ): Promise<ImportView> {
    return this.prisma.$transaction(async (tx) => {
      const item = await this.find(tx, params.id);
      if (item.status === 'committing' || item.status === 'committed') return viewImport(item);
      const unconfirmed = statsSchema.parse(item.stats ?? {}).usesUnconfirmedPolicy;
      if (unconfirmed && !(body.acceptUnconfirmed && can(actor, 'policies.manage'))) {
        throw new ApiError('import_unconfirmed');
      }
      await this.move(tx, item, ['previewed'], { status: 'committing', error: null });
      await audit(tx, actor, 'import.commit_started', 'import', item.id, {
        acceptUnconfirmed: unconfirmed,
      });
      return viewImport(await this.find(tx, item.id));
    });
  }

  @Route(imports.rollback)
  rollback(
    @Input() { params }: RequestOf<typeof imports.rollback>,
    @CurrentActor() actor: Actor,
  ): Promise<ImportView> {
    return this.prisma.$transaction(
      async (tx) => {
        const item = await this.find(tx, params.id);
        // An import that stopped halfway can be undone too.
        const since = item.committedAt ?? (item.checkpointRow > 0 ? item.createdAt : null);
        if (!since || since.getTime() < Date.now() - ROLLBACK_MS) {
          throw new ApiError(
            'import_not_ready',
            'Only an import from the last 7 days can be undone.',
          );
        }
        await this.move(tx, item, ['committed', 'previewed'], { status: 'rolled_back' });
        const rows = await tx.importRow.findMany({
          where: { importId: item.id, status: 'committed' },
          orderBy: { rowNumber: 'asc' },
          select: { result: true },
        });
        const results = rows.map((row) => rowResultSchema.parse(row.result));
        const idsOf = (action: 'create' | 'update') =>
          results.flatMap((r) => (r.action === action && r.orderId ? r.orderId : []));
        const created = idsOf('create');
        const updated = idsOf('update');
        const laterChange = await tx.auditLog.findFirst({
          where: {
            entity: 'order',
            actorId: { not: SYSTEM_ACTOR.userId },
            OR: [{ entityId: { in: created } }, { entityId: { in: updated }, at: { gt: since } }],
          },
        });
        if (laterChange) throw new ApiError('import_changed_since');
        await this.removeOrders(tx, created);
        const { policy } = await this.policies.current(tx);
        const statuses = await loadStatusBook(tx);
        // Newest first, in case two rows updated the same order.
        for (const result of results.reverse()) {
          if (result.action === 'update') {
            await this.restore(tx, result, policy.version, statuses);
          }
        }
        await audit(tx, actor, 'import.rolled_back', 'import', item.id, {
          orders: created.length + updated.length,
        });
        return viewImport(await this.find(tx, item.id));
      },
      { timeout: TIMEOUT_MS },
    );
  }

  @Route(imports.report)
  report(
    @Input() { params }: RequestOf<typeof imports.report>,
  ): Promise<ResponseOf<typeof imports.report>> {
    return this.reports.report(params.id);
  }

  @Route(imports.createPlaceholderAgents)
  createPlaceholderAgents(
    @Input() input: RequestOf<typeof imports.createPlaceholderAgents>,
    @CurrentActor() actor: Actor,
  ): Promise<ImportView> {
    return this.reports.createPlaceholderAgents(input, actor);
  }

  private async removeOrders(tx: Prisma.TransactionClient, ids: string[]): Promise<void> {
    const deletedAt = new Date();
    const gone = { deletedAt, version: { increment: 1 } };
    const orders = await tx.order.findMany({
      where: { id: { in: ids } },
      select: { customerId: true },
    });
    await tx.order.updateMany({ where: { id: { in: ids } }, data: gone });
    await tx.orderException.updateMany({ where: { orderId: { in: ids } }, data: gone });
    await tx.customer.updateMany({
      where: {
        id: { in: orders.map((order) => order.customerId) },
        orders: { none: { deletedAt: null } },
      },
      data: gone,
    });
  }

  /** Returns an updated order to its earlier state by adding history, never by removing it. */
  private async restore(
    tx: Prisma.TransactionClient,
    result: ReturnType<typeof rowResultSchema.parse>,
    policyVersion: number,
    statuses: StatusBook,
  ): Promise<void> {
    const { orderId, before } = result;
    if (!orderId || !before) return;
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
    const details = {
      actorId: SYSTEM_ACTOR.userId,
      policyVersion,
      origin: 'system' as const,
      occurredAt: new Date(),
      forced: true,
      reason: 'The import was rolled back',
    };
    let { version } = order;
    const service = before.service as ServiceStatus;
    // The status the order had, when it still exists on the same stage; else the stage default.
    const recorded = before.statusId ? statuses.get(before.statusId) : undefined;
    const status = recorded?.stage === service ? recorded : statuses.defaultFor(service);
    const current = statuses.current(order);
    if (status.id !== current.id) {
      version = await setService(tx, { ...order, statusId: current.id }, status, details);
    }
    const commission = before.commission as CommissionStatus;
    if (commission !== order.commissionStatus) {
      version = await setCommission(tx, { ...order, version }, commission, details);
    }
    const filled = (fields: string[]) =>
      Object.fromEntries(fields.filter((f) => before.filled.includes(f)).map((f) => [f, null]));
    await updateOrder(
      tx,
      { id: orderId, version },
      filled(['installDate', 'orderNumber', 'accountId', 'serviceAddressId']),
    );
    await tx.customer.update({
      where: { id: order.customerId },
      data: { ...filled(['phone', 'email']), version: { increment: 1 } },
    });
  }

  private async find(tx: Prisma.TransactionClient, id: string): Promise<Import> {
    const item = await tx.import.findFirst({ where: { id, deletedAt: null } });
    if (!item) throw new ApiError('not_found');
    return item;
  }

  /** Changes the import's status only if it is still in an expected one. */
  private async move(
    tx: Prisma.TransactionClient,
    item: Import,
    from: Import['status'][],
    data: Prisma.ImportUpdateManyMutationInput,
  ): Promise<void> {
    const { count } = await tx.import.updateMany({
      where: { id: item.id, version: item.version, status: { in: from } },
      data: { ...data, lockedUntil: null, version: { increment: 1 } },
    });
    if (count === 0) throw new ApiError('import_not_ready');
  }
}
