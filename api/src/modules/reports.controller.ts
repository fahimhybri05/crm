import {
  api,
  ORDER_EXPORT_COLUMNS,
  type OrderExportColumn,
  type RequestOf,
  type ResponseOf,
} from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import { daysBetween } from '@crm/domain';
import { Controller, Inject, Res } from '@nestjs/common';
import { stringify } from 'csv-stringify/sync';
import type { FastifyReply } from 'fastify';
import { can, type Actor } from '../common/actor.js';
import { audit } from '../common/audit.js';
import { safeCell } from '../common/csv.js';
import { XLSX_TYPE, XlsxWriter, type XlsxKind } from '../common/xlsx.js';
import { addDays, toDate, toIsoDate } from '../common/format.js';
import { PolicyService } from '../common/policy.service.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { scopedOrders } from '../common/scope.js';
import { PRISMA } from '../common/tokens.js';
import { orderWhere } from '../orders/order-reader.js';
import { orderInclude, summarizeOrder, type OrderSummary } from '../orders/order-view.js';
import { loadStatusBook } from '../orders/status-book.js';

const { reports } = api;
type Range = RequestOf<typeof reports.summary>['query'];
type Figures = ResponseOf<typeof reports.summary>['current'];
type Status = Pick<OrderSummary, 'serviceStatus' | 'commissionStatus'>;

const EXPORT_LIMIT = 50_000;
const EXPORT_CHUNK = 1000;

const isInstalled = (s: Status) => ['installed', 'disconnected'].includes(s.serviceStatus);
const isMissing = (s: Status) => ['missing', 'disputed'].includes(s.commissionStatus);
const ratio = (part: number, whole: number) => (whole === 0 ? null : part / whole);

const inRange = ({ from, to, agentId, sourceId }: Range, actor: Actor): Prisma.OrderWhereInput => ({
  AND: [
    scopedOrders(actor),
    {
      deletedAt: null,
      serviceStatus: { not: 'draft' },
      saleDate: { gte: toDate(from), lte: toDate(to) },
      agentId,
      sourceId,
    },
  ],
});

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

const EXPORT_COLUMNS: Readonly<Record<OrderExportColumn, (order: OrderSummary) => unknown>> = {
  orderId: (o) => o.id,
  saleDate: (o) => o.saleDate,
  installDate: (o) => o.installDate,
  customer: (o) => o.customer.name,
  customerType: (o) => o.customer.type,
  orderType: (o) => o.orderType,
  accountNumber: (o) => o.accountNumber,
  orderNumber: (o) => o.orderNumber,
  province: (o) => o.province,
  products: (o) => o.products.map((product) => product.name).join(', '),
  agent: (o) => o.agent.code,
  source: (o) => o.source.name,
  status: (o) => o.status.name,
  serviceStatus: (o) => o.serviceStatus,
  commissionStatus: (o) => o.commissionStatus,
  renewal: (o) => (o.isRenewal ? 'yes' : 'no'),
  openExceptions: (o) => o.openExceptions,
};
const ALL_COLUMNS = Object.keys(EXPORT_COLUMNS) as OrderExportColumn[];
/** How each column is written in a workbook; everything else is text. */
const XLSX_KINDS: Readonly<Record<OrderExportColumn, XlsxKind>> = {
  ...(Object.fromEntries(ALL_COLUMNS.map((column) => [column, 'text'])) as Record<
    OrderExportColumn,
    XlsxKind
  >),
  saleDate: 'date',
  installDate: 'date',
  openExceptions: 'number',
};

@Controller()
export class ReportsController {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PolicyService) private readonly policies: PolicyService,
  ) {}

  @Route(reports.summary)
  async summary(
    @Input() { query }: RequestOf<typeof reports.summary>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof reports.summary>> {
    const days = daysBetween(query.from, query.to) + 1;
    const previousRange = {
      ...query,
      from: addDays(query.from, -days),
      to: addDays(query.from, -1),
    };
    const [current, previous] = await Promise.all([
      this.figures(query, actor),
      this.figures(previousRange, actor),
    ]);
    return { current, previous };
  }

  private async figures(range: Range, actor: Actor): Promise<Figures> {
    const where = inRange(range, actor);
    const paidOrder = { AND: [where, { commissionStatus: 'paid' as const }] };
    const paidEvent = { toStatus: 'paid' as const, order: paidOrder };
    const [statuses, dates, amount, paidWithAmount] = await Promise.all([
      this.countStatuses(where),
      this.prisma.order.findMany({
        where: {
          AND: [where, { serviceStatus: { in: ['installed', 'disconnected'] } }],
          installDate: { not: null },
        },
        select: { saleDate: true, installDate: true },
      }),
      this.prisma.payoutEvent.aggregate({ where: paidEvent, _sum: { amountCents: true } }),
      this.prisma.order.count({
        where: {
          AND: [
            paidOrder,
            { payoutEvents: { some: { toStatus: 'paid', amountCents: { not: null } } } },
          ],
        },
      }),
    ]);
    const count = (matches: (status: Status) => boolean) =>
      statuses.filter(matches).reduce((sum, status) => sum + status.count, 0);
    const orders = count(() => true);
    const installed = count(isInstalled);
    const paid = count((s) => s.commissionStatus === 'paid');
    return {
      orders,
      installed,
      cancelled: count((s) => s.serviceStatus === 'cancelled'),
      paid,
      missing: count(isMissing),
      clawedBack: count((s) => s.commissionStatus === 'clawed_back'),
      installRate: ratio(installed, orders),
      paidRate: ratio(paid, installed),
      medianDaysToInstall: median(
        dates.flatMap(({ saleDate, installDate }) =>
          installDate ? [daysBetween(toIsoDate(saleDate), toIsoDate(installDate))] : [],
        ),
      ),
      // Provider payments are the dealer's commission.
      paidAmountCents: can(actor, 'commission.view_dealer')
        ? Number(amount._sum.amountCents ?? 0)
        : null,
      paidWithoutAmount: paid - paidWithAmount,
    };
  }

  @Route(reports.statusCounts)
  async statusCounts(
    @Input() { query }: RequestOf<typeof reports.statusCounts>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof reports.statusCounts>> {
    return { items: await this.countStatuses(inRange(query, actor)) };
  }

  private async countStatuses(where: Prisma.OrderWhereInput) {
    const groups = await this.prisma.order.groupBy({
      by: ['serviceStatus', 'commissionStatus'],
      where,
      _count: { _all: true },
    });
    return groups.map(({ _count, ...status }) => ({ ...status, count: _count._all }));
  }

  @Route(reports.daily)
  async daily(
    @Input() { query }: RequestOf<typeof reports.daily>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof reports.daily>> {
    const { from, to } = query;
    const [sold, installed] = await Promise.all([
      this.prisma.order.groupBy({
        by: ['saleDate'],
        where: inRange(query, actor),
        _count: { _all: true },
      }),
      this.prisma.order.groupBy({
        by: ['installDate'],
        where: {
          AND: [
            scopedOrders(actor),
            {
              deletedAt: null,
              serviceStatus: { in: ['installed', 'disconnected'] },
              installDate: { gte: toDate(from), lte: toDate(to) },
              agentId: query.agentId,
              sourceId: query.sourceId,
            },
          ],
        },
        _count: { _all: true },
      }),
    ]);
    const soldOn = new Map(sold.map((g) => [toIsoDate(g.saleDate), g._count._all]));
    const installedOn = new Map(
      installed.flatMap((g) =>
        g.installDate ? [[toIsoDate(g.installDate), g._count._all] as const] : [],
      ),
    );
    const items = Array.from({ length: daysBetween(from, to) + 1 }, (_, index) => {
      const date = addDays(from, index);
      return { date, sold: soldOn.get(date) ?? 0, installed: installedOn.get(date) ?? 0 };
    });
    return { items };
  }

  @Route(reports.missingAging)
  async missingAging(
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof reports.missingAging>> {
    const { today } = await this.policies.current(this.prisma);
    const groups = await this.prisma.order.groupBy({
      by: ['installDate', 'commissionStatus'],
      where: {
        AND: [
          scopedOrders(actor),
          { deletedAt: null, commissionStatus: { in: ['missing', 'disputed'] } },
        ],
      },
      _count: { _all: true },
    });
    const buckets = (['0-30', '31-60', '61-90', '90+', 'no_install_date'] as const).map(
      (bucket) => ({ bucket, missing: 0, disputed: 0 }),
    );
    for (const { installDate, commissionStatus, _count } of groups) {
      const age = installDate && daysBetween(toIsoDate(installDate), today);
      const index = age === null ? 4 : age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3;
      const bucket = buckets[index];
      if (bucket) bucket[commissionStatus === 'missing' ? 'missing' : 'disputed'] += _count._all;
    }
    return { items: buckets };
  }

  @Route(reports.breakdown)
  async breakdown(
    @Input() { query }: RequestOf<typeof reports.breakdown>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof reports.breakdown>> {
    const { by, ...range } = query;
    const rows = new Map<string, ResponseOf<typeof reports.breakdown>['items'][number]>();
    const add = (name: string, status: Status, count: number) => {
      const row = rows.get(name) ?? {
        name,
        orders: 0,
        installed: 0,
        paid: 0,
        missing: 0,
        clawedBack: 0,
        paidRate: null,
      };
      row.orders += count;
      if (isInstalled(status)) row.installed += count;
      if (status.commissionStatus === 'paid') row.paid += count;
      if (isMissing(status)) row.missing += count;
      if (status.commissionStatus === 'clawed_back') row.clawedBack += count;
      row.paidRate = ratio(row.paid, row.installed);
      rows.set(name, row);
    };
    if (by === 'product') {
      const lines = await this.prisma.orderLine.findMany({
        where: { deletedAt: null, order: inRange(range, actor) },
        select: {
          product: { select: { name: true } },
          order: { select: { serviceStatus: true, commissionStatus: true } },
        },
      });
      for (const line of lines) add(line.product.name, line.order, 1);
    } else {
      const groups = await this.prisma.order.groupBy({
        by: ['agentId', 'sourceId', 'serviceStatus', 'commissionStatus'],
        where: inRange(range, actor),
        _count: { _all: true },
      });
      const names = new Map(
        by === 'agent'
          ? (await this.prisma.agent.findMany()).map((a) => [a.id, a.displayName])
          : (await this.prisma.leadSource.findMany()).map((s) => [s.id, s.name]),
      );
      for (const group of groups) {
        const id = by === 'agent' ? group.agentId : group.sourceId;
        add(names.get(id) ?? id, group, group._count._all);
      }
    }
    return {
      items: [...rows.values()].sort((a, b) => b.orders - a.orders || a.name.localeCompare(b.name)),
    };
  }

  @Route(reports.exportOrders)
  async exportOrders(
    @Input() { query }: RequestOf<typeof reports.exportOrders>,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const { columns = ALL_COLUMNS, ...filters } = query;
    const parts = [
      stringify([columns.map((column) => ORDER_EXPORT_COLUMNS[column])], { bom: true }),
    ];
    const total = await this.eachExportChunk(filters, actor, (rows) => {
      parts.push(
        stringify(rows.map((o) => columns.map((column) => safeCell(EXPORT_COLUMNS[column](o))))),
      );
    });
    await audit(this.prisma, actor, 'orders.exported', 'report', 'orders.csv', {
      rows: total,
      columns,
      format: 'csv',
    });
    void reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', 'attachment; filename="orders.csv"');
    return parts.join('');
  }

  @Route(reports.exportOrdersXlsx)
  async exportOrdersXlsx(
    @Input() { query }: RequestOf<typeof reports.exportOrdersXlsx>,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const { columns = ALL_COLUMNS, ...filters } = query;
    const workbook = new XlsxWriter(
      'Orders',
      columns.map((column) => ({ header: ORDER_EXPORT_COLUMNS[column], kind: XLSX_KINDS[column] })),
    );
    const total = await this.eachExportChunk(filters, actor, (rows) => {
      for (const order of rows)
        workbook.add(columns.map((column) => EXPORT_COLUMNS[column](order)));
    });
    const file = await workbook.finish();
    await audit(this.prisma, actor, 'orders.exported', 'report', 'orders.xlsx', {
      rows: total,
      columns,
      format: 'xlsx',
    });
    void reply
      .header('content-type', XLSX_TYPE)
      .header('content-disposition', 'attachment; filename="orders.xlsx"');
    return file;
  }

  /** Reads the filtered orders in id order, chunk by chunk, up to the export limit. */
  private async eachExportChunk(
    filters: Omit<RequestOf<typeof reports.exportOrders>['query'], 'columns'>,
    actor: Actor,
    write: (rows: OrderSummary[]) => void,
  ): Promise<number> {
    let total = 0;
    let after: string | undefined;
    const statuses = await loadStatusBook(this.prisma);
    while (total < EXPORT_LIMIT) {
      const orders = await this.prisma.order.findMany({
        where: { AND: [orderWhere(filters, actor), after ? { id: { gt: after } } : {}] },
        orderBy: { id: 'asc' },
        take: Math.min(EXPORT_CHUNK, EXPORT_LIMIT - total),
        include: orderInclude,
      });
      write(orders.map((order) => summarizeOrder(order, statuses)));
      total += orders.length;
      after = orders.at(-1)?.id;
      if (orders.length < EXPORT_CHUNK) break;
    }
    return total;
  }
}
