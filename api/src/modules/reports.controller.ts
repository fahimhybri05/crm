import {
  api,
  ORDER_EXPORT_COLUMNS,
  type OrderExportColumn,
  type RequestOf,
  type ResponseOf,
} from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import { daysBetween, ORDER_TYPES } from '@crm/domain';
import { Controller, Inject, Res } from '@nestjs/common';
import { stringify } from 'csv-stringify/sync';
import type { FastifyReply } from 'fastify';
import { can, type Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { safeCell } from '../common/csv.js';
import { XLSX_TYPE, XlsxWriter, type XlsxKind } from '../common/xlsx.js';
import { addDays, businessDayStart, toDate, toIsoDate } from '../common/format.js';
import { PolicyService } from '../common/policy.service.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { scopedOrders } from '../common/scope.js';
import { CONFIG, PRISMA } from '../common/tokens.js';
import type { Config } from '../config.js';
import { scopedLeads } from '../leads/lead-view.js';
import { orderWhere } from '../orders/order-reader.js';
import { orderInclude, summarizeOrder, type OrderSummary } from '../orders/order-view.js';
import { fromDbType } from '../orders/order-type.js';
import { loadStatusBook } from '../orders/status-book.js';

const { reports } = api;
type Range = RequestOf<typeof reports.summary>['query'];
type Figures = ResponseOf<typeof reports.summary>['current'];
type Status = Pick<OrderSummary, 'serviceStatus' | 'commissionStatus'>;
type BreakdownRow = ResponseOf<typeof reports.breakdown>['items'][number];
type ExportQuery = RequestOf<typeof reports.exportReport>['query'];
interface Table {
  name: string;
  columns: { header: string; kind: XlsxKind }[];
  rows: unknown[][];
}

const EXPORT_LIMIT = 50_000;
const EXPORT_CHUNK = 1000;

const isInstalled = (s: Status) => ['installed', 'disconnected'].includes(s.serviceStatus);
const isMissing = (s: Status) => ['missing', 'disputed'].includes(s.commissionStatus);
const ratio = (part: number, whole: number) => (whole === 0 ? null : part / whole);
/** How a deactivated or removed agent, source or product is named in a download. */
const labelled = (row: { name: string; inactive: boolean }) =>
  row.inactive ? `${row.name} (inactive)` : row.name;
const ORDER_TYPE_LABELS: Readonly<Record<string, string>> = {
  residential: 'Residential',
  business: 'Business',
  mobile: 'Mobile',
  '5g': '5G',
};
const MAX_FUNNEL_ROWS = 50;
/** A lead someone worked: it moved on to working or converted. Closed leads were never worked. */
const isContacted = (stage: string | undefined) => stage === 'working' || stage === 'converted';
const LEAD_CHANNEL_LABELS: Readonly<Record<string, string>> = {
  website: 'Website',
  manual: 'Added by hand',
};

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

interface Named {
  name: string;
  inactive: boolean;
}

/** A rate as a fraction 0 to 1; a workbook shows it with two decimals. */
const rateColumn = (header: string) => ({ header, kind: 'rate' as const });
/** A rate goes into CSV as a fraction with four decimals; other values as safe cells. */
const csvValue = (value: unknown, kind: XlsxKind | undefined): unknown =>
  kind === 'rate' && typeof value === 'number' ? value.toFixed(4) : safeCell(value);

@Controller()
export class ReportsController {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PolicyService) private readonly policies: PolicyService,
    @Inject(CONFIG) private readonly config: Config,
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
    return { items: await this.dailyRows(query, actor) };
  }

  private async dailyRows(
    query: Range,
    actor: Actor,
  ): Promise<ResponseOf<typeof reports.daily>['items']> {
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
    return Array.from({ length: daysBetween(from, to) + 1 }, (_, index) => {
      const date = addDays(from, index);
      return { date, sold: soldOn.get(date) ?? 0, installed: installedOn.get(date) ?? 0 };
    });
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
    return { items: await this.breakdownRows(query, actor) };
  }

  private async breakdownRows(
    { by, ...range }: RequestOf<typeof reports.breakdown>['query'],
    actor: Actor,
  ): Promise<BreakdownRow[]> {
    const rows = new Map<string, BreakdownRow>();
    /** Installed orders whose commission was taken back: an order cancelled later is left out. */
    const installedClawedBack = new Map<string, number>();
    const add = (key: string, named: Named, status: Status, count: number) => {
      const row = rows.get(key) ?? {
        name: named.name,
        inactive: named.inactive,
        orders: 0,
        installed: 0,
        cancelled: 0,
        paid: 0,
        missing: 0,
        clawedBack: 0,
        paidRate: null,
        cancelRate: null,
        clawbackRate: null,
      };
      row.orders += count;
      if (isInstalled(status)) row.installed += count;
      if (status.serviceStatus === 'cancelled') row.cancelled += count;
      if (status.commissionStatus === 'paid') row.paid += count;
      if (isMissing(status)) row.missing += count;
      if (status.commissionStatus === 'clawed_back') {
        row.clawedBack += count;
        if (isInstalled(status)) {
          installedClawedBack.set(key, (installedClawedBack.get(key) ?? 0) + count);
        }
      }
      row.paidRate = ratio(row.paid, row.installed);
      row.cancelRate = ratio(row.cancelled, row.orders);
      row.clawbackRate = ratio(installedClawedBack.get(key) ?? 0, row.installed);
      rows.set(key, row);
    };
    const named = (item: { name: string; active: boolean; deletedAt: Date | null }): Named => ({
      name: item.name,
      inactive: !item.active || item.deletedAt !== null,
    });
    if (by === 'product') {
      // Counted in the database, one status pair at a time, so no order line is loaded.
      const where = inRange(range, actor);
      const pairs = await this.countStatuses(where);
      const counted = await Promise.all(
        pairs.map(async (status) => ({
          status,
          groups: await this.prisma.orderLine.groupBy({
            by: ['productId'],
            where: {
              deletedAt: null,
              order: {
                AND: [
                  where,
                  {
                    serviceStatus: status.serviceStatus,
                    commissionStatus: status.commissionStatus,
                  },
                ],
              },
            },
            _count: { _all: true },
          }),
        })),
      );
      const productIds = [
        ...new Set(counted.flatMap(({ groups }) => groups.map((group) => group.productId))),
      ];
      const products = new Map(
        (
          await this.prisma.product.findMany({
            where: { id: { in: productIds } },
            select: { id: true, name: true, active: true, deletedAt: true },
          })
        ).map((product) => [product.id, named(product)]),
      );
      for (const { status, groups } of counted) {
        for (const group of groups) {
          const product = products.get(group.productId) ?? {
            name: group.productId,
            inactive: true,
          };
          add(group.productId, product, status, group._count._all);
        }
      }
    } else {
      const groups = await this.prisma.order.groupBy({
        by: ['agentId', 'sourceId', 'serviceStatus', 'commissionStatus'],
        where: inRange(range, actor),
        _count: { _all: true },
      });
      const select = { id: true, active: true, deletedAt: true } as const;
      const names = new Map(
        by === 'agent'
          ? (await this.prisma.agent.findMany({ select: { ...select, displayName: true } })).map(
              (agent) => [agent.id, named({ ...agent, name: agent.displayName })],
            )
          : (await this.prisma.leadSource.findMany({ select: { ...select, name: true } })).map(
              (source) => [source.id, named(source)],
            ),
      );
      for (const group of groups) {
        const id = by === 'agent' ? group.agentId : group.sourceId;
        add(id, names.get(id) ?? { name: id, inactive: true }, group, group._count._all);
      }
    }
    return [...rows.values()].sort((a, b) => b.orders - a.orders || a.name.localeCompare(b.name));
  }

  @Route(reports.monthly)
  async monthly(
    @Input() { query }: RequestOf<typeof reports.monthly>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof reports.monthly>> {
    return { items: await this.monthlyRows(query, actor) };
  }

  private async monthlyRows(
    range: Range,
    actor: Actor,
  ): Promise<ResponseOf<typeof reports.monthly>['items']> {
    const groups = await this.prisma.order.groupBy({
      by: ['saleDate', 'orderType', 'serviceStatus'],
      where: inRange(range, actor),
      _count: { _all: true },
    });
    const rows = new Map<string, ResponseOf<typeof reports.monthly>['items'][number]>();
    for (const group of groups) {
      const month = toIsoDate(group.saleDate).slice(0, 7);
      const key = `${month}|${group.orderType ?? ''}`;
      const row = rows.get(key) ?? {
        month,
        orderType: fromDbType(group.orderType),
        orders: 0,
        installed: 0,
        cancelled: 0,
        installRate: null,
      };
      const count = group._count._all;
      row.orders += count;
      if (['installed', 'disconnected'].includes(group.serviceStatus)) row.installed += count;
      if (group.serviceStatus === 'cancelled') row.cancelled += count;
      row.installRate = ratio(row.installed, row.orders);
      rows.set(key, row);
    }
    const types: readonly string[] = ORDER_TYPES;
    const typeOrder = (type: string | null) => (type === null ? types.length : types.indexOf(type));
    return [...rows.values()].sort(
      (a, b) => a.month.localeCompare(b.month) || typeOrder(a.orderType) - typeOrder(b.orderType),
    );
  }

  @Route(reports.leadFunnel)
  async leadFunnel(
    @Input() { query }: RequestOf<typeof reports.leadFunnel>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof reports.leadFunnel>> {
    return { items: await this.leadFunnelRows(query, actor) };
  }

  private async leadFunnelRows(
    { from, to, by }: RequestOf<typeof reports.leadFunnel>['query'],
    actor: Actor,
  ): Promise<ResponseOf<typeof reports.leadFunnel>['items']> {
    if (!can(actor, 'leads.view')) {
      throw new ApiError('forbidden', 'The lead funnel needs "leads.view" as well.');
    }
    const zone = this.config.businessTimeZone;
    const arrived: Prisma.LeadWhereInput = {
      AND: [
        scopedLeads(actor),
        {
          createdAt: {
            gte: businessDayStart(from, zone),
            lt: businessDayStart(addDays(to, 1), zone),
          },
        },
      ],
    };
    // A lead counts as converted while the order made from it still exists.
    const converted: Prisma.LeadWhereInput = {
      AND: [arrived, { convertedOrder: { is: { deletedAt: null } } }],
    };
    // Grouped only on the column the report names: these are free text from the website form.
    const groups = async (where: Prisma.LeadWhereInput) =>
      by === 'service'
        ? (
            await this.prisma.lead.groupBy({
              by: ['serviceInterest', 'statusId'],
              where,
              _count: { _all: true },
            })
          ).map((group) => ({
            name: group.serviceInterest?.trim() || 'Not given',
            statusId: group.statusId,
            count: group._count._all,
          }))
        : (
            await this.prisma.lead.groupBy({
              by: ['channel', 'utmSource', 'statusId'],
              where,
              _count: { _all: true },
            })
          ).map((group) => ({
            name: group.utmSource?.trim() || (LEAD_CHANNEL_LABELS[group.channel] ?? group.channel),
            statusId: group.statusId,
            count: group._count._all,
          }));
    const [all, sold, statuses] = await Promise.all([
      groups(arrived),
      groups(converted),
      this.prisma.leadStatus.findMany({ select: { id: true, stage: true } }),
    ]);
    const stageOf = new Map(statuses.map((status) => [status.id, status.stage]));
    type Row = ResponseOf<typeof reports.leadFunnel>['items'][number];
    const rows = new Map<string, Row>();
    const rowOf = (name: string): Row => {
      const key = name.toLowerCase();
      const row = rows.get(key) ?? {
        name,
        leads: 0,
        contacted: 0,
        converted: 0,
        contactRate: null,
        conversionRate: null,
      };
      rows.set(key, row);
      return row;
    };
    for (const group of all) {
      const row = rowOf(group.name);
      row.leads += group.count;
      if (isContacted(stageOf.get(group.statusId))) row.contacted += group.count;
    }
    for (const group of sold) rowOf(group.name).converted += group.count;
    const sorted = [...rows.values()].sort(
      (a, b) => b.leads - a.leads || a.name.localeCompare(b.name),
    );
    // Free text can make many rows; the smallest are added up as one.
    const shown = sorted.slice(0, MAX_FUNNEL_ROWS);
    const rest = sorted.slice(MAX_FUNNEL_ROWS);
    if (rest.length > 0) {
      shown.push({
        name: `Other (${rest.length})`,
        leads: rest.reduce((sum, row) => sum + row.leads, 0),
        contacted: rest.reduce((sum, row) => sum + row.contacted, 0),
        converted: rest.reduce((sum, row) => sum + row.converted, 0),
        contactRate: null,
        conversionRate: null,
      });
    }
    return shown.map((row) => ({
      ...row,
      contactRate: ratio(row.contacted, row.leads),
      conversionRate: ratio(row.converted, row.leads),
    }));
  }

  @Route(reports.exportReport)
  async exportReport(
    @Input() { query }: RequestOf<typeof reports.exportReport>,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const table = await this.reportTable(query, actor);
    const body = stringify(
      [
        table.columns.map((column) => column.header),
        ...table.rows.map((row) =>
          row.map((value, index) => csvValue(value, table.columns[index]?.kind)),
        ),
      ],
      { bom: true },
    );
    await this.auditReport(actor, query, table, 'csv');
    void reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${query.report}.csv"`);
    return body;
  }

  @Route(reports.exportReportXlsx)
  async exportReportXlsx(
    @Input() { query }: RequestOf<typeof reports.exportReportXlsx>,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const table = await this.reportTable(query, actor);
    const workbook = new XlsxWriter(table.name, table.columns);
    for (const row of table.rows) workbook.add(row);
    const file = await workbook.finish();
    await this.auditReport(actor, query, table, 'xlsx');
    void reply
      .header('content-type', XLSX_TYPE)
      .header('content-disposition', `attachment; filename="${query.report}.xlsx"`);
    return file;
  }

  private auditReport(actor: Actor, query: ExportQuery, table: Table, format: string) {
    return audit(this.prisma, actor, 'reports.exported', 'report', query.report, {
      rows: table.rows.length,
      from: query.from,
      to: query.to,
      ...(query.by && { by: query.by }),
      format,
    });
  }

  /** One report as a table, from the same code as its endpoint. Rates are fractions 0 to 1. */
  private async reportTable(query: ExportQuery, actor: Actor): Promise<Table> {
    const { report, by, ...range } = query;
    const n = (header: string) => ({ header, kind: 'number' as const });
    const t = (header: string) => ({ header, kind: 'text' as const });
    switch (report) {
      case 'monthly':
        return {
          name: 'Monthly summary',
          columns: [
            t('Month'),
            t('Order type'),
            n('Orders'),
            n('Installed'),
            n('Cancelled'),
            rateColumn('Conversion'),
          ],
          rows: (await this.monthlyRows(range, actor)).map((row) => [
            row.month,
            row.orderType ? (ORDER_TYPE_LABELS[row.orderType] ?? row.orderType) : 'Not set',
            row.orders,
            row.installed,
            row.cancelled,
            row.installRate,
          ]),
        };
      case 'breakdown': {
        const dimension = by === 'source' || by === 'product' ? by : 'agent';
        return {
          name: `By ${dimension}`,
          columns: [
            t(dimension === 'agent' ? 'Agent' : dimension === 'source' ? 'Source' : 'Product'),
            n('Orders'),
            n('Installed'),
            n('Cancelled'),
            n('Paid'),
            n('Missing'),
            n('Clawed back'),
            rateColumn('Paid rate'),
            rateColumn('Cancel rate'),
            rateColumn('Clawback rate'),
          ],
          rows: (await this.breakdownRows({ ...range, by: dimension }, actor)).map((row) => [
            labelled(row),
            row.orders,
            row.installed,
            row.cancelled,
            row.paid,
            row.missing,
            row.clawedBack,
            row.paidRate,
            row.cancelRate,
            row.clawbackRate,
          ]),
        };
      }
      case 'lead-funnel': {
        const dimension = by === 'service' ? 'service' : 'source';
        return {
          name: 'Lead funnel',
          columns: [
            t(dimension === 'service' ? 'Service' : 'Source'),
            n('Leads'),
            n('Contacted'),
            n('Converted'),
            rateColumn('Contact rate'),
            rateColumn('Conversion rate'),
          ],
          rows: (await this.leadFunnelRows({ ...range, by: dimension }, actor)).map((row) => [
            row.name,
            row.leads,
            row.contacted,
            row.converted,
            row.contactRate,
            row.conversionRate,
          ]),
        };
      }
      case 'status-counts':
        return {
          name: 'Status counts',
          columns: [t('Service status'), t('Commission status'), n('Orders')],
          rows: (await this.countStatuses(inRange(range, actor))).map((row) => [
            row.serviceStatus,
            row.commissionStatus,
            row.count,
          ]),
        };
      case 'daily':
        return {
          name: 'Daily',
          columns: [{ header: 'Date', kind: 'date' }, n('Sold'), n('Installed')],
          rows: (await this.dailyRows(range, actor)).map((row) => [
            row.date,
            row.sold,
            row.installed,
          ]),
        };
    }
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
