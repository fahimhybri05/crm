'use client';

import { api, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useCallback, useMemo, useState } from 'react';
import { z } from 'zod';
import type { ChartColors, ChartOption } from '@/components/chart';
import { DataTable } from '@/components/data-table';
import { FilterBar, type FilterChipItem } from '@/components/filter-bar';
import { LazyChart } from '@/components/lazy-chart';
import { COMMISSION_LABELS, LineStatus, serviceLabel } from '@/components/line-status';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty, ErrorNotice, Loading } from '@/components/ui/feedback';
import { SelectField, TextField, type Option } from '@/components/ui/field';
import { useApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDate, formatMoney, formatNumber, formatRate, plural, shiftDate } from '@/lib/format';
import { useReferenceOptions } from '@/lib/reference';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';
import { AgingChart, useMissing } from './aging-chart';

interface ReportFilter {
  from: string;
  to: string;
  agentId?: string;
  sourceId?: string;
}

const FILTERS = ['from', 'to', 'agentId', 'sourceId'] as const;
const uuidSchema = z.uuid();

function periodsFor(today: string): Record<string, { from: string; to: string; label: string }> {
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  const lastOfPrevious = shiftDate(firstOfMonth, -1);
  return {
    week: { label: 'Last 7 days', from: shiftDate(today, -6), to: today },
    month30: { label: 'Last 30 days', from: shiftDate(today, -29), to: today },
    quarter: { label: 'Last 90 days', from: shiftDate(today, -89), to: today },
    month: { label: 'This month', from: firstOfMonth, to: today },
    previous: {
      label: 'Last month',
      from: `${lastOfPrevious.slice(0, 7)}-01`,
      to: lastOfPrevious,
    },
    year: { label: 'This year', from: `${today.slice(0, 4)}-01-01`, to: today },
  };
}

export function Dashboard() {
  const { today } = useSession();
  const { values, set } = useFilters(FILTERS);
  const { agents, sources } = useReferenceOptions();
  const periods = periodsFor(today);

  const validFrom = z.iso.date().safeParse(values.from).success ? values.from : undefined;
  const validTo = z.iso.date().safeParse(values.to).success ? values.to : undefined;
  const to = validTo ?? today;
  const from = validFrom && validFrom <= to ? validFrom : shiftDate(to, -89);
  const agentId = uuidSchema.safeParse(values.agentId).success ? values.agentId : undefined;
  const sourceId = uuidSchema.safeParse(values.sourceId).success ? values.sourceId : undefined;

  const queryFilter: ReportFilter = {
    from,
    to,
    ...(agentId && { agentId }),
    ...(sourceId && { sourceId }),
  };

  const preset = Object.entries(periods).find(
    ([, period]) => period.from === from && period.to === to,
  )?.[0];

  const lookupLabel = (options: readonly Option[], id: string) =>
    options.find(([value]) => value === id)?.[1] ?? id;

  const chips: FilterChipItem[] = [
    ...(agentId
      ? [
          {
            key: 'agentId',
            label: 'Agent',
            value: lookupLabel(agents, agentId),
            onClear: () => set({ agentId: '' }),
          },
        ]
      : []),
    ...(sourceId
      ? [
          {
            key: 'sourceId',
            label: 'Source',
            value: lookupLabel(sources, sourceId),
            onClear: () => set({ sourceId: '' }),
          },
        ]
      : []),
  ];

  return (
    <Page title="Dashboard">
      <MoneyOut />
      <Panel flush>
        <FilterBar
          className="border-b-0"
          chips={chips}
          onClearAll={
            chips.length > 0 || preset !== 'quarter'
              ? () => set({ from: '', to: '', agentId: '', sourceId: '' })
              : undefined
          }
          primary={
            <>
              <SelectField
                label="Orders sold in"
                className="col-span-2 sm:w-44"
                options={[
                  ...Object.entries(periods).map(([key, period]) => [key, period.label] as const),
                  ...(preset ? [] : [['custom', 'Chosen dates'] as const]),
                ]}
                value={preset ?? 'custom'}
                onChange={(event) => {
                  const period = periods[event.target.value];
                  if (period) set({ from: period.from, to: period.to });
                }}
              />
              <TextField
                label="From"
                type="date"
                className="sm:w-40"
                max={to}
                value={from}
                onChange={(event) => event.target.value && set({ from: event.target.value, to })}
              />
              <TextField
                label="To"
                type="date"
                className="sm:w-40"
                min={from}
                value={to}
                onChange={(event) => event.target.value && set({ from, to: event.target.value })}
              />
              <SelectField
                label="Agent"
                empty="All agents"
                className="sm:w-44"
                options={agents}
                value={agentId ?? ''}
                onChange={(event) => set({ agentId: event.target.value })}
              />
              <SelectField
                label="Source"
                empty="All sources"
                className="sm:w-44"
                options={sources}
                value={sourceId ?? ''}
                onChange={(event) => set({ sourceId: event.target.value })}
              />
            </>
          }
        />
      </Panel>
      <Figures filter={queryFilter} />
      <Daily filter={queryFilter} />
      <div className="grid items-start gap-5 xl:grid-cols-[1.5fr_1fr]">
        <Breakdown filter={queryFilter} />
        <StatusBreakdown filter={queryFilter} />
      </div>
    </Page>
  );
}

/** The question this business opens the CRM with: which money has not arrived? */
function MoneyOut() {
  const { total } = useMissing();
  return (
    <section
      aria-label="Missing commission"
      className="grid items-center gap-6 rounded-xl border bg-surface p-6 shadow-xs md:grid-cols-[1fr_1.4fr]"
    >
      <div className="grid justify-items-start gap-3">
        <p className="text-2xl leading-snug font-semibold text-balance">
          {total === undefined
            ? 'Checking for missing commission…'
            : total === 0
              ? 'Every commission that is due has arrived or is still on time.'
              : `${plural(total, 'order is', 'orders are')} still waiting for overdue commission.`}
        </p>
        <Button asChild variant="primary">
          <Link href="/commission">Open the commission list</Link>
        </Button>
      </div>
      <AgingChart />
    </section>
  );
}

/** The same share in the period before, when there was one. */
const before = (rate: number | null) => (rate === null ? '' : `, ${formatRate(rate)} before`);

function Figures({ filter }: { filter: ReportFilter }) {
  const { data, error, isPlaceholderData, refetch } = useApi(api.reports.summary, {
    query: filter,
  });
  if (error && !data) return <ErrorNotice error={error} onRetry={() => void refetch()} />;
  if (!data) {
    return (
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-line md:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="grid gap-2 bg-surface px-5 py-4">
            <div className="h-4 w-20 animate-pulse rounded bg-ground" />
            <div className="h-7 w-16 animate-pulse rounded bg-ground" />
            <div className="h-3.5 w-28 animate-pulse rounded bg-ground" />
          </div>
        ))}
      </div>
    );
  }
  const { current, previous } = data;
  const figures: readonly [name: string, value: string, note: string][] = [
    ['Sold', formatNumber(current.orders), `${formatNumber(previous.orders)} in the period before`],
    [
      'Installed',
      formatNumber(current.installed),
      `${formatRate(current.installRate)} of sold${before(previous.installRate)}`,
    ],
    ['Cancelled', formatNumber(current.cancelled), `${formatNumber(previous.cancelled)} before`],
    [
      'Commission paid',
      formatNumber(current.paid),
      `${formatRate(current.paidRate)} of installed${before(previous.paidRate)}`,
    ],
    [
      'Known amount paid',
      formatMoney(current.paidAmountCents),
      current.paidWithoutAmount > 0
        ? `${plural(current.paidWithoutAmount, 'paid order has', 'paid orders have')} no amount`
        : 'All paid orders have an amount',
    ],
    [
      'Days to install',
      current.medianDaysToInstall === null ? '—' : String(current.medianDaysToInstall),
      'Half of the orders take this long or less',
    ],
  ];
  return (
    <div className={cn('grid gap-2', isPlaceholderData && 'opacity-70 transition-opacity')}>
      {error && <ErrorNotice error={error} onRetry={() => void refetch()} />}
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-line shadow-xs md:grid-cols-3 xl:grid-cols-6">
        {figures.map(([name, value, note]) => (
          <div key={name} className="grid content-start gap-0.5 bg-surface px-5 py-4">
            <dt className="text-sm text-muted">{name}</dt>
            <dd className="text-xl font-semibold tracking-tight">{value}</dd>
            <dd className="text-xs text-muted">{note}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

type DailyRow = ResponseOf<typeof api.reports.daily>['items'][number];
const dailyColumns: ColumnDef<DailyRow>[] = [
  {
    id: 'date',
    header: 'Date',
    accessorKey: 'date',
    meta: { filterVariant: 'dateRange' },
    cell: ({ row }) => formatDate(row.original.date),
  },
  {
    id: 'sold',
    header: 'Sold',
    accessorKey: 'sold',
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => formatNumber(row.original.sold),
  },
  {
    id: 'installed',
    header: 'Installed',
    accessorKey: 'installed',
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => formatNumber(row.original.installed),
  },
];

function Daily({ filter }: { filter: ReportFilter }) {
  const { data, error, isPending, isPlaceholderData, isFetching, refetch } = useApi(
    api.reports.daily,
    { query: filter },
  );
  const option = useCallback(
    (colors: ChartColors): ChartOption => {
      const items = data?.items ?? [];
      const line = (name: string, color: string, values: number[]) => ({
        name,
        type: 'line' as const,
        data: values,
        color,
        lineStyle: { width: 2 },
        symbol: 'circle',
        symbolSize: 8,
        showSymbol: items.length === 1,
      });
      return {
        grid: { left: 0, right: 8, top: 40, bottom: 0, containLabel: true },
        legend: { left: 0, top: 0, icon: 'roundRect', textStyle: { color: colors.ink } },
        tooltip: {
          trigger: 'axis',
          backgroundColor: colors.surface,
          borderColor: colors.line,
          textStyle: { color: colors.ink },
        },
        xAxis: {
          type: 'category',
          boundaryGap: false,
          data: items.map((item) => formatDate(item.date)),
          axisLine: { lineStyle: { color: colors.line } },
          axisTick: { show: false },
          axisLabel: { color: colors.muted, hideOverlap: true },
        },
        yAxis: {
          type: 'value',
          minInterval: 1,
          splitLine: { lineStyle: { color: colors.line } },
          axisLabel: { color: colors.muted },
        },
        series: [
          line(
            'Sold',
            colors.service,
            items.map((item) => item.sold),
          ),
          line(
            'Installed',
            colors.commission,
            items.map((item) => item.installed),
          ),
        ],
      };
    },
    [data],
  );
  const days = useMemo(
    () => data?.items.filter((item) => item.sold + item.installed > 0) ?? [],
    [data],
  );
  return (
    <Panel title="Orders each day">
      {isPending && !data && <Loading label="Loading daily chart" />}
      <ErrorNotice error={error} onRetry={() => void refetch()} />
      {data && days.length === 0 && (
        <Empty
          illustration="no-chart-data"
          size="compact"
          title="No orders in this period"
          description="Choose other dates or filters to see them."
        />
      )}
      {days.length > 0 && (
        <>
          <LazyChart label="Orders sold and installed each day" option={option} />
          <details className="mt-3 text-muted">
            <summary className="cursor-pointer text-sm font-medium hover:text-ink">
              Show as a table
            </summary>
            <div className="mt-2 overflow-hidden rounded-lg border bg-surface">
              <DataTable
                label="Orders each day"
                gridId="dashboard-daily"
                query={{
                  data: { items: days },
                  error: null,
                  isPending: false,
                  isPlaceholderData,
                  isFetching,
                  refetch,
                }}
                columns={dailyColumns}
                initialDensity="compact"
                enableColumnSettings={false}
                maxHeight="max-h-72"
                empty={
                  <Empty
                    illustration="no-filter-results"
                    size="compact"
                    title="No daily activity"
                  />
                }
              />
            </div>
          </details>
        </>
      )}
    </Panel>
  );
}

type BreakdownRow = ResponseOf<typeof api.reports.breakdown>['items'][number];
const count = (
  id: 'orders' | 'installed' | 'paid' | 'missing' | 'clawedBack',
  header: string,
): ColumnDef<BreakdownRow> => ({
  id,
  header,
  accessorKey: id,
  meta: { numeric: true },
  cell: ({ row }) => formatNumber(row.original[id]),
});
const breakdownColumns: ColumnDef<BreakdownRow>[] = [
  {
    id: 'name',
    header: 'Name',
    accessorKey: 'name',
    meta: { hideable: false, filterVariant: 'text' },
    cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
  },
  count('orders', 'Sold'),
  count('installed', 'Installed'),
  count('paid', 'Paid'),
  count('missing', 'Missing'),
  count('clawedBack', 'Clawed back'),
  {
    id: 'rate',
    header: 'Paid of installed',
    accessorFn: (row) => row.paidRate ?? -1,
    cell: ({ row }) => {
      const { paidRate } = row.original;
      return (
        <div className="flex items-center gap-2.5">
          <span className="h-1.5 w-24 overflow-hidden rounded-full bg-line" aria-hidden>
            <span
              className="block h-full rounded-full bg-commission"
              style={{ width: `${(paidRate ?? 0) * 100}%` }}
            />
          </span>
          {formatRate(paidRate)}
        </div>
      );
    },
  },
];
const GROUPINGS = [
  ['agent', 'By agent'],
  ['source', 'By source'],
  ['product', 'By product'],
] as const;

function Breakdown({ filter }: { filter: ReportFilter }) {
  const [by, setBy] = useState<(typeof GROUPINGS)[number][0]>('agent');
  const query = useApi(api.reports.breakdown, { query: { ...filter, by } });
  return (
    <Panel flush>
      <DataTable
        title="Who and what brings paid orders"
        label="Orders by group"
        gridId="dashboard-breakdown"
        maxHeight="max-h-[28rem]"
        query={query}
        columns={breakdownColumns}
        toolbarExtra={
          <SelectField
            compact
            label="Group"
            className="w-36"
            options={GROUPINGS}
            value={by}
            onChange={(event) => setBy(event.target.value as typeof by)}
          />
        }
        empty={
          <Empty illustration="no-filter-results" size="compact" title="No orders in this period" />
        }
      />
    </Panel>
  );
}

type StatusCountRow = ResponseOf<typeof api.reports.statusCounts>['items'][number] & {
  share: number;
};

const statusCountColumns: ColumnDef<StatusCountRow>[] = [
  {
    id: 'status',
    header: 'Status pair',
    accessorFn: (row) =>
      `${serviceLabel(row.serviceStatus)} / ${COMMISSION_LABELS[row.commissionStatus]}`,
    meta: { hideable: false, filterVariant: 'multiSelect' },
    cell: ({ row: { original } }) => (
      <LineStatus service={original.serviceStatus} commission={original.commissionStatus} />
    ),
  },
  {
    id: 'count',
    header: 'Orders',
    accessorKey: 'count',
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => <span className="font-semibold">{formatNumber(row.original.count)}</span>,
  },
  {
    id: 'share',
    header: 'Share',
    accessorKey: 'share',
    meta: { numeric: true },
    cell: ({ row }) => formatRate(row.original.share),
  },
];

function StatusBreakdown({ filter }: { filter: ReportFilter }) {
  const query = useApi(api.reports.statusCounts, { query: filter });
  const rows = useMemo<StatusCountRow[]>(() => {
    const items = query.data?.items ?? [];
    const total = items.reduce((sum, item) => sum + item.count, 0);
    return items.map((item) => ({
      ...item,
      share: total > 0 ? item.count / total : 0,
    }));
  }, [query.data]);

  return (
    <Panel flush>
      <DataTable
        title="Status mix"
        subtitle="Service and commission states in this period."
        label="Orders by status"
        gridId="dashboard-status"
        maxHeight="max-h-[28rem]"
        query={{
          data: query.data ? { items: rows } : undefined,
          error: query.error,
          isPending: query.isPending,
          isPlaceholderData: query.isPlaceholderData,
          isFetching: query.isFetching,
          refetch: query.refetch,
        }}
        columns={statusCountColumns}
        initialDensity="compact"
        enableColumnSettings={false}
        empty={
          <Empty illustration="no-filter-results" size="compact" title="No orders in this period" />
        }
      />
    </Panel>
  );
}
