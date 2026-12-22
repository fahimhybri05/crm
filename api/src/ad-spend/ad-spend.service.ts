import type { api, RequestOf, ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import {
  addMonths,
  costPer,
  EARNING_STAGES,
  mapAdSpendHeaders,
  monthStart,
  parseSpendAmount,
  parseSpendMonth,
  type IsoMonth,
} from '@crm/domain';
import { Inject, Injectable } from '@nestjs/common';
import { stringify } from 'csv-stringify/sync';
import type { Actor } from '../common/actor.js';
import { ApiError, isUniqueViolation } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { safeCell } from '../common/csv.js';
import { formatCents, toDate, toIsoDate } from '../common/format.js';
import { scopedOrders } from '../common/scope.js';
import { PRISMA } from '../common/tokens.js';
import { readCsv } from '../imports/read-csv.js';

type Api = (typeof api)['adSpend'];
type Req<K extends keyof Api> = RequestOf<Api[K]>;
type Res<K extends keyof Api> = ResponseOf<Api[K]>;
type Db = PrismaClient | Prisma.TransactionClient;
type ImportRow = Res<'importCsv'>['rows'][number];
type Figures = Res<'performance'>['total'];

const sourceSelect = { source: { select: { id: true, name: true } } } as const;
type SpendRow = Prisma.AdSpendGetPayload<{ include: typeof sourceSelect }>;

const toMonth = (date: Date): IsoMonth => toIsoDate(date).slice(0, 7);
/** One live amount per source and month (unique in the database). */
const liveKey = (sourceId: string, month: IsoMonth): string => `${sourceId}|${month}`;

const rangeWhere = ({ from, to }: { from: IsoMonth; to: IsoMonth }) => ({
  gte: toDate(monthStart(from)),
  lt: toDate(monthStart(addMonths(to, 1))),
});

const view = (row: SpendRow): Res<'create'> => ({
  id: row.id,
  version: row.version,
  source: row.source,
  month: toMonth(row.month),
  amountCents: Number(row.amountCents),
  currency: row.currency,
  note: row.note,
});

const figures = (spendCents: number, sales: number, installs: number): Figures => ({
  spendCents,
  sales,
  installs,
  costPerSaleCents: costPer(spendCents, sales),
  costPerInstallCents: costPer(spendCents, installs),
});

/** Ad spend per lead source and month, and how it compares with sales and installs. */
@Injectable()
export class AdSpendService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async list({ query }: Req<'list'>): Promise<Res<'list'>> {
    const rows = await this.prisma.adSpend.findMany({
      where: { month: rangeWhere(query), deletedAt: null },
      include: sourceSelect,
      orderBy: [{ month: 'desc' }, { source: { name: 'asc' } }],
    });
    return { items: rows.map(view) };
  }

  async create({ body }: Req<'create'>, actor: Actor): Promise<Res<'create'>> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await requireSources(tx, [body.sourceId]);
        const taken = await tx.adSpend.count({
          where: { liveKey: liveKey(body.sourceId, body.month) },
        });
        if (taken > 0) throw duplicate();
        const row = await tx.adSpend.create({
          data: {
            sourceId: body.sourceId,
            month: toDate(monthStart(body.month)),
            amountCents: BigInt(body.amountCents),
            note: body.note ?? null,
            liveKey: liveKey(body.sourceId, body.month),
            createdById: actor.userId,
          },
          include: sourceSelect,
        });
        await audit(tx, actor, 'ad_spend.created', 'ad_spend', row.id, {
          sourceId: body.sourceId,
          month: body.month,
          amountCents: body.amountCents,
        });
        return view(row);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicate();
      throw error;
    }
  }

  update({ params, body }: Req<'update'>, version: number, actor: Actor): Promise<Res<'update'>> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.adSpend.findFirst({ where: { id: params.id, deletedAt: null } });
      if (!current) throw new ApiError('not_found');
      const { count } = await tx.adSpend.updateMany({
        where: { id: current.id, version, deletedAt: null },
        data: {
          ...(body.amountCents !== undefined && { amountCents: BigInt(body.amountCents) }),
          ...(body.note !== undefined && { note: body.note }),
          ...(body.removed && { deletedAt: new Date(), liveKey: null }),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw new ApiError('version_conflict');
      await audit(
        tx,
        actor,
        body.removed ? 'ad_spend.removed' : 'ad_spend.changed',
        'ad_spend',
        current.id,
        {
          ...(body.amountCents !== undefined && {
            amountCents: { from: Number(current.amountCents), to: body.amountCents },
          }),
          ...(body.note !== undefined && { note: { from: current.note, to: body.note } }),
        },
      );
      const row = await tx.adSpend.findUniqueOrThrow({
        where: { id: current.id },
        include: sourceSelect,
      });
      return view(row);
    });
  }

  /**
   * Reads a file of month, source and amount rows. Without "apply" it only says what each row
   * would do; with it, every row is written in one transaction, or none when one has a problem.
   */
  async importCsv({ body }: Req<'importCsv'>, actor: Actor): Promise<Res<'importCsv'>> {
    const { headers, rows: raw } = readCsv(Buffer.from(body.csv, 'utf8'));
    const mapped = mapAdSpendHeaders(headers);
    if (!mapped.ok) {
      throw new ApiError(
        'invalid_file',
        `The file needs a column for: ${mapped.missing.join(', ')}. Use headers such as "month", "source" and "amount".`,
      );
    }
    const { columns } = mapped;
    if (!body.apply)
      return {
        applied: false,
        created: 0,
        updated: 0,
        rows: await this.plan(this.prisma, raw, columns),
      };
    return this.prisma
      .$transaction(
        async (tx) => {
          const rows = await this.plan(tx, raw, columns);
          if (rows.some((row) => row.problem !== null)) {
            throw new ApiError(
              'invalid_file',
              'Some rows have a problem. Fix them in the file, then read it again.',
            );
          }
          let created = 0;
          let updated = 0;
          for (const row of rows) {
            if (row.action === 'same' || !row.source || !row.month || row.amountCents === null) {
              continue;
            }
            const key = liveKey(row.source.id, row.month);
            if (row.action === 'create') {
              const saved = await tx.adSpend.create({
                data: {
                  sourceId: row.source.id,
                  month: toDate(monthStart(row.month)),
                  amountCents: BigInt(row.amountCents),
                  liveKey: key,
                  note: 'Imported from a file',
                  createdById: actor.userId,
                },
                select: { id: true },
              });
              await audit(tx, actor, 'ad_spend.created', 'ad_spend', saved.id, {
                sourceId: row.source.id,
                month: row.month,
                amountCents: row.amountCents,
                imported: true,
              });
              created += 1;
            } else {
              const current = await tx.adSpend.findUnique({ where: { liveKey: key } });
              // Changed by someone else since the preview was read: refuse rather than overwrite.
              if (!current || Number(current.amountCents) !== row.previousCents) {
                throw new ApiError('version_conflict');
              }
              const { count } = await tx.adSpend.updateMany({
                where: { id: current.id, version: current.version, deletedAt: null },
                data: { amountCents: BigInt(row.amountCents), version: { increment: 1 } },
              });
              if (count === 0) throw new ApiError('version_conflict');
              await audit(tx, actor, 'ad_spend.changed', 'ad_spend', current.id, {
                amountCents: { from: row.previousCents, to: row.amountCents },
                imported: true,
              });
              updated += 1;
            }
          }
          return { applied: true, created, updated, rows };
        },
        { timeout: 60_000 },
      )
      .catch((error: unknown) => {
        // Someone added the same source and month while the file was being written.
        if (isUniqueViolation(error)) throw new ApiError('version_conflict');
        throw error;
      });
  }

  async performance(
    { query }: Pick<Req<'performance'>, 'query'>,
    actor: Actor,
  ): Promise<Res<'performance'>> {
    // Spend is the company's, so it is only divided by every order; a narrower scope would
    // inflate the cost per sale.
    if (actor.scope.kind !== 'all') {
      throw new ApiError('forbidden', 'The ad spend report needs access to every order.');
    }
    const range = rangeWhere(query);
    const scope = scopedOrders(actor);
    const [spend, sold, installed] = await Promise.all([
      this.prisma.adSpend.groupBy({
        by: ['sourceId', 'month'],
        where: { month: range, deletedAt: null },
        _sum: { amountCents: true },
      }),
      this.prisma.order.groupBy({
        by: ['sourceId', 'saleDate'],
        where: {
          AND: [scope, { deletedAt: null, serviceStatus: { not: 'draft' }, saleDate: range }],
        },
        _count: { _all: true },
      }),
      this.prisma.order.groupBy({
        by: ['sourceId', 'installDate'],
        where: {
          AND: [
            scope,
            { deletedAt: null, serviceStatus: { in: [...EARNING_STAGES] }, installDate: range },
          ],
        },
        _count: { _all: true },
      }),
    ]);
    // Orders are grouped by day, then added up per month here.
    const cells = new Map<string, { spend: number; sales: number; installs: number }>();
    const cell = (sourceId: string, month: IsoMonth) => {
      const key = `${month}|${sourceId}`;
      let value = cells.get(key);
      if (!value) {
        value = { spend: 0, sales: 0, installs: 0 };
        cells.set(key, value);
      }
      return value;
    };
    for (const row of spend)
      cell(row.sourceId, toMonth(row.month)).spend += Number(row._sum.amountCents ?? 0n);
    for (const row of sold) cell(row.sourceId, toMonth(row.saleDate)).sales += row._count._all;
    for (const row of installed) {
      if (row.installDate) cell(row.sourceId, toMonth(row.installDate)).installs += row._count._all;
    }
    const sourceIds = [...new Set([...cells.keys()].map((key) => key.split('|')[1] ?? ''))];
    const sources = await this.prisma.leadSource.findMany({
      where: { id: { in: sourceIds } },
      select: { id: true, name: true },
    });
    const names = new Map(sources.map((source) => [source.id, source]));
    const rows = [...cells.entries()]
      .map(([key, value]) => {
        const [month = '', sourceId = ''] = key.split('|');
        return {
          month,
          source: names.get(sourceId) ?? { id: sourceId, name: '' },
          ...figures(value.spend, value.sales, value.installs),
        };
      })
      .sort((a, b) => b.month.localeCompare(a.month) || a.source.name.localeCompare(b.source.name));
    const totals = new Map<string, { spend: number; sales: number; installs: number }>();
    for (const row of rows) {
      const total = totals.get(row.source.id) ?? { spend: 0, sales: 0, installs: 0 };
      total.spend += row.spendCents;
      total.sales += row.sales;
      total.installs += row.installs;
      totals.set(row.source.id, total);
    }
    const perSource = [...totals.entries()]
      .map(([sourceId, total]) => ({
        source: names.get(sourceId) ?? { id: sourceId, name: '' },
        ...figures(total.spend, total.sales, total.installs),
      }))
      .sort((a, b) => a.source.name.localeCompare(b.source.name));
    const sum = (pick: (row: (typeof perSource)[number]) => number) =>
      perSource.reduce((total, row) => total + pick(row), 0);
    return {
      rows,
      sources: perSource,
      total: figures(
        sum((row) => row.spendCents),
        sum((row) => row.sales),
        sum((row) => row.installs),
      ),
    };
  }

  async performanceCsv(input: Req<'performanceCsv'>, actor: Actor): Promise<string> {
    const report = await this.performance({ query: input.query }, actor);
    const header = [
      'Month',
      'Source',
      'Spend',
      'Sales',
      'Installs',
      'Cost per sale',
      'Cost per install',
    ];
    const line = (month: string, source: string, row: Figures) => [
      month,
      safeCell(source),
      formatCents(row.spendCents),
      String(row.sales),
      String(row.installs),
      formatCents(row.costPerSaleCents),
      formatCents(row.costPerInstallCents),
    ];
    const body = [
      ...report.rows.map((row) => line(row.month, row.source.name, row)),
      ...report.sources.map((row) => line('All months', row.source.name, row)),
      line('All months', 'All sources', report.total),
    ];
    await audit(this.prisma, actor, 'ad_spend.report_exported', 'report', 'ad-performance.csv', {
      from: input.query.from,
      to: input.query.to,
    });
    return stringify([header, ...body], { bom: true });
  }

  /** What each row of a file would do, with the problem that stops it, if any. */
  private async plan(
    db: Db,
    raw: readonly Record<string, string>[],
    columns: { month: string; source: string; amount: string },
  ): Promise<ImportRow[]> {
    const sources = await db.leadSource.findMany({
      where: { deletedAt: null },
      select: { id: true, code: true, name: true },
    });
    const find = (text: string) => {
      const value = text.trim().toLowerCase();
      return sources.find(
        (source) => source.code.toLowerCase() === value || source.name.toLowerCase() === value,
      );
    };
    const parsed = raw.map((cells, index) => {
      const month = parseSpendMonth(cells[columns.month] ?? '');
      const source = find(cells[columns.source] ?? '');
      const amountCents = parseSpendAmount(cells[columns.amount] ?? '');
      const problem = !month
        ? 'The month is not a month, such as 2026-11 or Nov 2026'
        : !source
          ? 'No lead source has this code or name'
          : amountCents === null
            ? 'The amount is not a dollar amount, such as 1,200.50'
            : null;
      return {
        line: index + 2,
        month,
        source: source ? { id: source.id, name: source.name } : null,
        amountCents,
        problem,
      };
    });
    const keys = parsed.flatMap((row) =>
      row.source && row.month ? [liveKey(row.source.id, row.month)] : [],
    );
    const stored = await db.adSpend.findMany({
      where: { liveKey: { in: [...new Set(keys)] } },
      select: { liveKey: true, amountCents: true },
    });
    const current = new Map(stored.map((row) => [row.liveKey, Number(row.amountCents)]));
    const firstLine = new Map<string, number>();
    return parsed.map((row): ImportRow => {
      const key = row.source && row.month ? liveKey(row.source.id, row.month) : null;
      let problem = row.problem;
      if (key && problem === null) {
        const earlier = firstLine.get(key);
        if (earlier !== undefined) problem = `The same source and month are on line ${earlier}`;
        else firstLine.set(key, row.line);
      }
      const previous = key ? current.get(key) : undefined;
      return {
        ...row,
        problem,
        previousCents: previous ?? null,
        action:
          problem !== null
            ? null
            : previous === undefined
              ? 'create'
              : previous === row.amountCents
                ? 'same'
                : 'update',
      };
    });
  }
}

const duplicate = () =>
  new ApiError(
    'already_exists',
    'This source already has an amount for this month. Change it instead.',
  );

async function requireSources(db: Db, ids: readonly string[]): Promise<void> {
  const unique = [...new Set(ids)];
  const found = await db.leadSource.count({ where: { id: { in: unique }, deletedAt: null } });
  if (found !== unique.length) throw new ApiError('invalid_reference');
}
