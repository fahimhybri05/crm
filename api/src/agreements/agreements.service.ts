import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import { SYSTEM_USER_ID, type AgreementItemStatus, type Prisma, type PrismaClient } from '@crm/db';
import {
  AGREEMENT_PARSER_VERSION,
  fileNameHint,
  findPdf,
  needsReview,
  parseAgreement,
  parseUnknown,
  serviceLineKey,
  suggestProducts,
  type AgreementFields,
  type PdfProblem,
} from '@crm/domain';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sha256 } from '../auth/crypto.js';
import { can, type Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { lockRows } from '../common/row-locks.js';
import { addDays, businessToday, toDate } from '../common/format.js';
import { afterId, toPage } from '../common/paging.js';
import type { UploadedFile } from '../common/route.js';
import { CONFIG, FILE_STORAGE, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';
import { ocrPdf, pdfText, PdfToolMissing } from '../files/pdf-text.js';
import type { FileStorage } from '../files/storage.js';
import { createKey, OrderWriter } from '../orders/order-writer.js';
import {
  detailItem,
  fieldsOf,
  itemInclude,
  scopedItems,
  summarizeItem,
  type ItemDetail,
  type ItemRow,
  type ItemSummary,
} from './agreement-view.js';

type Req<K extends keyof typeof api.agreements> = RequestOf<(typeof api.agreements)[K]>;

const MAX_ATTEMPTS = 5;
const LOCK_MS = 5 * 60_000;
/** Fewer characters than this means the PDF is a scan without a text layer. */
const MIN_TEXT = 40;
const REVIEWABLE: AgreementItemStatus[] = ['extracted', 'needs_review', 'duplicate'];

const PDF_PROBLEMS: Record<PdfProblem, string> = {
  not_pdf: 'The file is not a PDF.',
  encrypted: 'The PDF is password-protected. Save an unprotected copy and upload that.',
  active_content: 'The PDF holds scripts or embedded files, so it was refused.',
};

const NO_OCR =
  'The PDF has no text layer (a scan), and text recognition is not installed on the server. Enter the fields from the preview.';
const NOTHING_RECOGNISED =
  'No text could be recognised in this scan. Enter the fields from the preview.';

type Method = 'text' | 'ocr';
interface Reading {
  text: string;
  method: Method;
  /** Set when the file needed OCR and none was possible. */
  problem: string | null;
}

const hasText = (text: string): boolean => text.replace(/\s+/g, '').length >= MIN_TEXT;

const fieldsFrom = ({ text, problem }: Reading): AgreementFields =>
  problem ? { ...parseUnknown(''), warnings: [problem] } : parseAgreement(text);

const toJson = (fields: AgreementFields): Prisma.InputJsonObject =>
  JSON.parse(JSON.stringify(fields)) as Prisma.InputJsonObject;

const GAVE_UP = 'Reading this file stopped the worker on every attempt';
const FILE_REMOVED = 'The file was removed under the retention rules';
const NOT_READ = 'The file could not be read';
const TOOL_MISSING = 'A PDF reading tool is not installed on the server';

@Injectable()
export class AgreementsService {
  private readonly logger = new Logger(AgreementsService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    @Inject(OrderWriter) private readonly orders: OrderWriter,
  ) {}

  async createBatch(
    { body }: Req<'createBatch'>,
    actor: Actor,
  ): Promise<ResponseOf<typeof api.agreements.createBatch>> {
    // An agent's uploads are always their own sales.
    const agentId = actor.agentId ?? body.agentId ?? null;
    const [agent, source] = await Promise.all([
      agentId &&
        this.prisma.agent.findFirst({ where: { id: agentId, active: true, deletedAt: null } }),
      body.sourceId &&
        this.prisma.leadSource.findFirst({
          where: { id: body.sourceId, active: true, deletedAt: null },
        }),
    ]);
    if ((agentId && !agent) || (body.sourceId && !source)) throw new ApiError('invalid_reference');
    const batch = await this.prisma.$transaction(async (tx) => {
      const created = await tx.uploadBatch.create({
        data: {
          agentId,
          sourceId: body.sourceId ?? null,
          saleDate: body.saleDate ? toDate(body.saleDate) : null,
          createdById: actor.userId,
        },
      });
      await audit(tx, actor, 'agreement_batch.created', 'upload_batch', created.id);
      return created;
    });
    return {
      id: batch.id,
      agentId: batch.agentId,
      sourceId: batch.sourceId,
      saleDate: body.saleDate ?? null,
      createdAt: batch.createdAt.toISOString(),
    };
  }

  async upload(batchId: string, file: UploadedFile, actor: Actor): Promise<ItemSummary> {
    const batch = await this.prisma.uploadBatch.findFirst({
      where: {
        id: batchId,
        deletedAt: null,
        ...(actor.scope.kind !== 'all' && { createdById: actor.userId }),
      },
      select: { id: true },
    });
    if (!batch) throw new ApiError('not_found');
    if (file.content.length > this.config.files.agreementMaxBytes) {
      throw new ApiError('file_too_large');
    }
    const span = findPdf(file.content);
    if (!span.ok) throw new ApiError('invalid_file', PDF_PROBLEMS[span.error]);
    const count = await this.prisma.agreementItem.count({ where: { batchId, deletedAt: null } });
    if (count >= this.config.files.batchLimit) throw new ApiError('batch_full');

    // Portals wrap some agreements in HTML; only the PDF itself is kept.
    const pdf = file.content.subarray(span.value.start, span.value.end);
    const hash = sha256(pdf);
    const earlier = await this.prisma.agreementItem.findFirst({
      where: { AND: [scopedItems(actor), { file: { sha256: hash } }] },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    // Stored before the rows; a failed insert leaves only unreferenced bytes, never a row without a file.
    const storageKey = await this.storage.put(pdf, 'pdf');
    const name = file.name.slice(0, 500) || 'agreement.pdf';
    const today = businessToday(this.config.businessTimeZone);
    const row = await this.prisma.$transaction(async (tx) => {
      const stored = await tx.storedFile.create({
        data: {
          sha256: hash,
          byteSize: pdf.length,
          mimeType: 'application/pdf',
          originalName: name,
          storageKey,
          createdById: actor.userId,
        },
      });
      const item = await tx.agreementItem.create({
        data: {
          batchId,
          fileId: stored.id,
          hint: { ...fileNameHint(name) },
          sameFileAs: earlier?.id ?? null,
          purgeAfter: toDate(addDays(today, this.config.files.retentionDays)),
          createdById: actor.userId,
        },
        include: itemInclude,
      });
      await audit(tx, actor, 'agreement.uploaded', 'agreement_item', item.id, {
        bytes: pdf.length,
        ...(earlier && { sameFileAs: earlier.id }),
      });
      return item;
    });
    return summarizeItem(row, await this.names([row]));
  }

  async list(
    { query }: Req<'list'>,
    actor: Actor,
  ): Promise<ResponseOf<typeof api.agreements.list>> {
    const rows = await this.prisma.agreementItem.findMany({
      where: {
        AND: [
          scopedItems(actor),
          afterId(query.cursor),
          {
            ...(query.status && { status: query.status }),
            ...(query.batchId && { batchId: query.batchId }),
          },
        ],
      },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
      include: itemInclude,
    });
    const names = await this.names(rows);
    return toPage(rows, query.limit, (row) => summarizeItem(row, names));
  }

  async counts(actor: Actor): Promise<ResponseOf<typeof api.agreements.counts>> {
    const groups = await this.prisma.agreementItem.groupBy({
      by: ['status'],
      where: scopedItems(actor),
      _count: { _all: true },
    });
    const counts = {
      processing: 0,
      extracted: 0,
      needs_review: 0,
      duplicate: 0,
      failed: 0,
      confirmed: 0,
      skipped: 0,
    };
    for (const group of groups) counts[group.status] = group._count._all;
    return counts;
  }

  async get(
    id: string,
    actor: Actor,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ItemDetail> {
    const row = await db.agreementItem.findFirst({
      where: { AND: [scopedItems(actor), { id }] },
      include: {
        ...itemInclude,
        batch: { select: { agentId: true, sourceId: true, saleDate: true } },
        // Readings asked for after confirming (written by the system) never change the item.
        runs: {
          where: { createdById: { not: SYSTEM_USER_ID } },
          orderBy: { id: 'desc' },
          take: 1,
          select: { method: true },
        },
      },
    });
    if (!row) throw new ApiError('not_found');
    const keys = (row.fields as AgreementFields | null)?.services.map((line) =>
      serviceLineKey(line.text),
    );
    const aliases = keys?.length
      ? await db.productAlias.findMany({
          where: {
            alias: { in: [...new Set(keys)] },
            deletedAt: null,
            product: { active: true, deletedAt: null },
          },
          select: { alias: true, productId: true },
        })
      : [];
    return detailItem(
      row,
      await this.names([row], db),
      row.batch,
      row.runs[0]?.method ?? null,
      new Map(aliases.map((alias) => [alias.alias, alias.productId])),
    );
  }

  async confirm(
    id: string,
    { body }: Req<'confirm'>,
    version: number,
    key: string,
    actor: Actor,
  ): Promise<ItemDetail> {
    const item = await this.prisma.agreementItem.findFirst({
      where: { AND: [scopedItems(actor), { id }] },
      select: { id: true, fileId: true, status: true, fields: true },
    });
    if (!item) throw new ApiError('not_found');
    const orderKey = `a:${id}:${key}`;
    if (!REVIEWABLE.includes(item.status)) {
      // A retry of the confirm that already succeeded gets the same answer.
      const earlier = await this.prisma.serviceEvent.findUnique({
        where: { idempotencyKey: createKey(actor, orderKey) },
        select: { id: true },
      });
      if (earlier) return this.get(id, actor);
      throw new ApiError('agreement_not_ready');
    }
    // Only a service line read from this agreement, with no product yet, can be remembered.
    const unmapped = new Set(
      suggestProducts(fieldsOf(item)?.services ?? [], new Map()).map((line) => line.key),
    );
    const remember = can(actor, 'reference.manage')
      ? body.rememberProducts.filter((pair) => unmapped.has(pair.key.toUpperCase()))
      : [];
    await this.orders.create(body.order, actor, orderKey, async (tx, orderId) => {
      const { count } = await tx.agreementItem.updateMany({
        where: { id, version, deletedAt: null, status: { in: REVIEWABLE } },
        data: { status: 'confirmed', orderId, lockedUntil: null, version: { increment: 1 } },
      });
      if (count === 0) throw await this.notReady(tx, id, version);
      await tx.storedFile.update({
        where: { id: item.fileId },
        data: { orderId, version: { increment: 1 } },
      });
      const remembered = await this.rememberProducts(tx, remember, actor);
      await audit(tx, actor, 'agreement.confirmed', 'agreement_item', id, {
        orderId,
        ...(remembered.length > 0 && { rememberedProducts: remembered }),
      });
    });
    return this.get(id, actor);
  }

  async skip(id: string, reason: string, version: number, actor: Actor): Promise<ItemDetail> {
    return this.prisma.$transaction(async (tx) => {
      await this.requireVisible(tx, id, actor);
      const { count } = await tx.agreementItem.updateMany({
        where: { id, version, deletedAt: null, status: { notIn: ['confirmed', 'skipped'] } },
        data: { status: 'skipped', lockedUntil: null, version: { increment: 1 } },
      });
      if (count === 0) throw await this.notReady(tx, id, version);
      await audit(tx, actor, 'agreement.skipped', 'agreement_item', id, { reason });
      return this.get(id, actor, tx);
    });
  }

  async retry(id: string, version: number, actor: Actor): Promise<ItemDetail> {
    return this.prisma.$transaction(async (tx) => {
      await this.requireVisible(tx, id, actor);
      const { count } = await tx.agreementItem.updateMany({
        // A confirmed agreement can be read again once its order was deleted.
        where: {
          id,
          version,
          deletedAt: null,
          OR: [{ status: { not: 'confirmed' } }, { order: { deletedAt: { not: null } } }],
        },
        data: {
          status: 'processing',
          orderId: null,
          attempts: 0,
          lockedUntil: null,
          error: null,
          version: { increment: 1 },
        },
      });
      if (count === 0) throw await this.notReady(tx, id, version);
      await audit(tx, actor, 'agreement.retried', 'agreement_item', id);
      return this.get(id, actor, tx);
    });
  }

  /**
   * Reads the next waiting upload. Returns false when there is none. Several workers can run:
   * each item is claimed with a short lock, and a crash leaves it for the next pass.
   */
  async processNext(): Promise<boolean> {
    const now = new Date();
    // A file whose reading crashed or hung the worker on every attempt never gets a failure path.
    await this.prisma.agreementItem.updateMany({
      where: {
        status: 'processing',
        deletedAt: null,
        attempts: { gte: MAX_ATTEMPTS },
        lockedUntil: { lt: now },
      },
      data: {
        status: 'failed',
        lockedUntil: null,
        error: GAVE_UP,
        version: { increment: 1 },
      },
    });
    const waiting = await this.prisma.agreementItem.findFirst({
      where: {
        status: 'processing',
        deletedAt: null,
        attempts: { lt: MAX_ATTEMPTS },
        OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
      },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        attempts: true,
        version: true,
        fileId: true,
        createdById: true,
        file: { select: { storageKey: true } },
      },
    });
    if (!waiting) return false;
    const { count } = await this.prisma.agreementItem.updateMany({
      where: { id: waiting.id, version: waiting.version, status: 'processing' },
      data: {
        attempts: { increment: 1 },
        lockedUntil: new Date(now.getTime() + LOCK_MS),
        version: { increment: 1 },
      },
    });
    // Another worker took it first.
    if (count === 0) return true;
    const attempt = waiting.attempts + 1;
    // Every later write matches this version, so a skip or retry made meanwhile always wins.
    const claimed = waiting.version + 1;
    try {
      const pdf = await this.storage.read(waiting.file.storageKey);
      const reading = await this.read(pdf);
      await this.saveReading({ ...waiting, version: claimed }, reading);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The file could not be read';
      const final = attempt >= MAX_ATTEMPTS || error instanceof PdfToolMissing;
      this.logger.error(`Reading agreement ${waiting.id} failed on attempt ${attempt}: ${message}`);
      await this.prisma.agreementItem.updateMany({
        where: { id: waiting.id, status: 'processing', version: claimed },
        data: {
          ...(final
            ? { status: 'failed', lockedUntil: null }
            : { lockedUntil: new Date(Date.now() + 2 ** attempt * 15_000) }),
          error: message.slice(0, 500),
          version: { increment: 1 },
        },
      });
    }
    return true;
  }

  /**
   * Reads one confirmed agreement again on request (spec §6.3 rule 7). Returns false when none
   * waits. The reading is kept beside the order; the item's own fields and the order never change.
   */
  async rereadNext(): Promise<boolean> {
    const now = new Date();
    const waiting = await this.prisma.agreementItem.findFirst({
      where: {
        rereadRequestedAt: { not: null },
        deletedAt: null,
        OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
      },
      orderBy: { rereadRequestedAt: 'asc' },
      select: {
        id: true,
        version: true,
        attempts: true,
        fileId: true,
        file: { select: { storageKey: true, purgedAt: true } },
      },
    });
    if (!waiting) return false;
    const { count } = await this.prisma.agreementItem.updateMany({
      where: { id: waiting.id, version: waiting.version },
      data: {
        attempts: { increment: 1 },
        lockedUntil: new Date(now.getTime() + LOCK_MS),
        version: { increment: 1 },
      },
    });
    if (count === 0) return true;
    const claimed = waiting.version + 1;
    const finish = (tx: Prisma.TransactionClient, error: string | null) =>
      tx.agreementItem.updateMany({
        where: { id: waiting.id, version: claimed },
        data: {
          rereadRequestedAt: null,
          rereadError: error?.slice(0, 500) ?? null,
          lockedUntil: null,
          version: { increment: 1 },
        },
      });
    // attempts counts this claim too, so a file that crashed the worker every time gives up here.
    if (waiting.attempts >= MAX_ATTEMPTS || waiting.file.purgedAt) {
      await finish(this.prisma, waiting.file.purgedAt ? FILE_REMOVED : GAVE_UP);
      return true;
    }
    try {
      const reading = await this.read(await this.storage.read(waiting.file.storageKey));
      const fields = fieldsFrom(reading);
      await this.prisma.$transaction(async (tx) => {
        // Held until commit: a purge that blanks this file waits, then blanks the new reading too.
        // Read after the lock, so both databases see a purge that committed first.
        await lockRows(tx, 'stored_files', [waiting.fileId], 'update');
        const kept = await tx.storedFile.count({ where: { id: waiting.fileId, purgedAt: null } });
        const { count: finished } = await finish(tx, kept ? null : FILE_REMOVED);
        // A purge ran meanwhile, or the item changed: no reading of removed data is kept.
        if (finished === 0 || !kept) return;
        await tx.extractionRun.create({
          data: {
            itemId: waiting.id,
            fileId: waiting.fileId,
            method: reading.method,
            template: fields.template,
            parserVersion: AGREEMENT_PARSER_VERSION,
            text: reading.text,
            fields: toJson(fields),
            createdById: SYSTEM_USER_ID,
          },
        });
      });
    } catch (error) {
      // Tool and storage messages can name paths: people see a fixed message, the log the class.
      const name = error instanceof Error ? error.name : 'Error';
      this.logger.error(`Reading agreement ${waiting.id} again failed (${name})`);
      const removed = await this.prisma.storedFile.count({
        where: { id: waiting.fileId, purgedAt: { not: null } },
      });
      const final =
        removed > 0 || waiting.attempts + 1 >= MAX_ATTEMPTS || error instanceof PdfToolMissing;
      const message =
        removed > 0 ? FILE_REMOVED : error instanceof PdfToolMissing ? TOOL_MISSING : NOT_READ;
      await (final
        ? finish(this.prisma, message)
        : this.prisma.agreementItem.updateMany({
            where: { id: waiting.id, version: claimed },
            data: {
              lockedUntil: new Date(Date.now() + 2 ** (waiting.attempts + 1) * 15_000),
              version: { increment: 1 },
            },
          }));
    }
    return true;
  }

  /** The text layer, or for a scan the text OCR recognised. */
  private async read(pdf: Uint8Array): Promise<Reading> {
    const text = await pdfText(this.config.files.pdftotext, pdf);
    if (hasText(text)) return { text, method: 'text', problem: null };
    let recognised: Buffer;
    try {
      recognised = await ocrPdf(this.config.files.ocrmypdf, pdf);
    } catch (error) {
      if (error instanceof PdfToolMissing) return { text, method: 'text', problem: NO_OCR };
      throw error;
    }
    const ocrText = await pdfText(this.config.files.pdftotext, recognised);
    return {
      text: ocrText,
      method: 'ocr',
      problem: hasText(ocrText) ? null : NOTHING_RECOGNISED,
    };
  }

  private async saveReading(
    claim: { id: string; version: number; fileId: string; createdById: string },
    { text, method, problem }: Reading,
  ): Promise<void> {
    const { id } = claim;
    const fields = fieldsFrom({ text, method, problem });
    const account = fields.accountNumber?.value ?? null;
    const orderNumber = fields.orderNumber?.value ?? null;
    const duplicate =
      account || orderNumber
        ? await this.prisma.order.findFirst({
            where: {
              deletedAt: null,
              OR: [
                ...(account
                  ? [{ account: { number: account.toUpperCase(), deletedAt: null } }]
                  : []),
                ...(orderNumber ? [{ orderNumber }] : []),
              ],
            },
            orderBy: { id: 'asc' },
            select: { id: true },
          })
        : null;
    const status: AgreementItemStatus = duplicate
      ? 'duplicate'
      : needsReview(fields)
        ? 'needs_review'
        : 'extracted';
    const json = toJson(fields);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.agreementItem.updateMany({
        where: { id, status: 'processing', version: claim.version, deletedAt: null },
        data: {
          status,
          fields: json,
          duplicateOrderId: duplicate?.id ?? null,
          error: null,
          lockedUntil: null,
          version: { increment: 1 },
        },
      });
      // A reviewer skipped or retried it meanwhile; their decision stands.
      if (count === 0) return;
      await tx.extractionRun.create({
        data: {
          itemId: id,
          fileId: claim.fileId,
          method,
          template: fields.template,
          parserVersion: AGREEMENT_PARSER_VERSION,
          text,
          fields: json,
          createdById: claim.createdById,
        },
      });
    });
  }

  private async rememberProducts(
    tx: Prisma.TransactionClient,
    pairs: readonly { key: string; productId: string }[],
    actor: Actor,
  ): Promise<{ alias: string; productId: string }[]> {
    if (pairs.length === 0) return [];
    const keys = [...new Set(pairs.map((pair) => pair.key.toUpperCase()))];
    const [existing, products] = await Promise.all([
      tx.productAlias.findMany({ where: { alias: { in: keys } }, select: { alias: true } }),
      tx.product.findMany({
        where: { id: { in: pairs.map((pair) => pair.productId) }, active: true, deletedAt: null },
        select: { id: true },
      }),
    ]);
    const taken = new Set(existing.map((alias) => alias.alias));
    const valid = new Set(products.map((product) => product.id));
    const fresh = new Map<string, string>();
    for (const { key, productId } of pairs) {
      const alias = key.toUpperCase();
      if (!taken.has(alias) && valid.has(productId) && !fresh.has(alias))
        fresh.set(alias, productId);
    }
    if (fresh.size === 0) return [];
    // Another reviewer may save the same line at the same moment; the first mapping stands.
    await tx.productAlias.createMany({
      data: [...fresh].map(([alias, productId]) => ({
        alias,
        productId,
        createdById: actor.userId,
      })),
      skipDuplicates: true,
    });
    const saved = await tx.productAlias.findMany({
      where: { alias: { in: [...fresh.keys()] }, createdById: actor.userId },
      select: { alias: true, productId: true },
    });
    return saved.filter((row) => fresh.get(row.alias) === row.productId);
  }

  private async requireVisible(
    tx: Prisma.TransactionClient,
    id: string,
    actor: Actor,
  ): Promise<void> {
    const found = await tx.agreementItem.findFirst({
      where: { AND: [scopedItems(actor), { id }] },
      select: { id: true },
    });
    if (!found) throw new ApiError('not_found');
  }

  private async notReady(
    tx: Prisma.TransactionClient,
    id: string,
    version: number,
  ): Promise<ApiError> {
    const current = await tx.agreementItem.findUnique({ where: { id }, select: { version: true } });
    return current && current.version !== version
      ? new ApiError('version_conflict')
      : new ApiError('agreement_not_ready');
  }

  private async names(
    rows: readonly ItemRow[],
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Map<string, string>> {
    const users = await db.user.findMany({
      where: { id: { in: [...new Set(rows.map((row) => row.createdById))] } },
      select: { id: true, displayName: true },
    });
    return new Map(users.map((user) => [user.id, user.displayName]));
  }
}
