'use client';

import { api, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import type { ChartColors, ChartOption } from '@/components/chart';
import { DataTable } from '@/components/data-table';
import { LazyChart } from '@/components/lazy-chart';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty, ErrorNotice, Loading } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { useApi } from '@/lib/api';
import { formatDate, formatMoney, formatNumber, formatRate, plural, shiftDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';
import { AgingChart, useMissing } from './aging-chart';

interface Range {
  from: string;
  to: string;
}
const FILTERS = ['from', 'to'] as const;

function periodsFor(today: string): Record<string, Range & { label: string }> {
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  const lastOfPrevious = shiftDate(firstOfMonth, -1);
  return {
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
  const periods = periodsFor(today);
  const range = {
    from: values.from ?? shiftDate(values.to ?? today, -89),
    to: values.to ?? today,
  };
  const preset = Object.entries(periods).find(
    ([, period]) => period.from === range.from && period.to === range.to,
  )?.[0];
  return (
    <Page title="Dashboard">
      <MoneyOut />
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <SelectField
          label="Orders sold in"
          className="w-44"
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
          className="w-40"
          max={range.to}
          value={range.from}
          onChange={(event) => event.target.value && set({ ...range, from: event.target.value })}
        />
        <TextField
          label="To"
          type="date"
          className="w-40"
          min={range.from}
          value={range.to}
          onChange={(event) => event.target.value && set({ ...range, to: event.target.value })}
        />
      </div>
      <Figures range={range} />
      <Daily range={range} />
      <Breakdown range={range} />
    </Page>
  );
}

/** The question this business opens the CRM with: which money has not arrived? */
function MoneyOut() {
  const { total } = useMissing();
  return (
    <section
      aria-label="Missing commission"
      className="grid items-center gap-6 rounded-lg border bg-surface p-6 md:grid-cols-[1fr_1.4fr]"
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

function Figures({ range }: { range: Range }) {
  const { data, error, refetch } = useApi(api.reports.summary, { query: range });
  if (error) return <ErrorNotice error={error} onRetry={() => void refetch()} />;
  if (!data) return <Loading />;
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
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-line md:grid-cols-3 xl:grid-cols-6">
      {figures.map(([name, value, note]) => (
        <div key={name} className="grid content-start gap-0.5 bg-surface px-5 py-4">
          <dt className="text-muted">{name}</dt>
          <dd className="text-xl font-semibold">{value}</dd>
          <dd className="text-sm text-muted">{note}</dd>
        </div>
      ))}
    </dl>
  );
}

function Daily({ range }: { range: Range }) {
  const { data, error, refetch } = useApi(api.reports.daily, { query: range });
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
  const days = data?.items.filter((item) => item.sold + item.installed > 0) ?? [];
  return (
    <Panel title="Orders each day">
      <ErrorNotice error={error} onRetry={() => void refetch()} />
      {data && days.length === 0 && (
        <Empty title="No orders in this period">Choose other dates to see them.</Empty>
      )}
      {days.length > 0 && (
        <>
          <LazyChart label="Orders sold and installed each day" option={option} />
          <details className="mt-3 text-muted">
            <summary>Show as a table</summary>
            <div className="mt-2 max-h-72 overflow-auto">
              <table className="w-full max-w-md text-left">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Sold</th>
                    <th scope="col">Installed</th>
                  </tr>
                </thead>
                <tbody>
                  {days.map((day) => (
                    <tr key={day.date}>
                      <td>{formatDate(day.date)}</td>
                      <td>{day.sold}</td>
                      <td>{day.installed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </Panel>
  );
}

type Row = ResponseOf<typeof api.reports.breakdown>['items'][number];
const count = (
  id: 'orders' | 'installed' | 'paid' | 'missing' | 'clawedBack',
  header: string,
): ColumnDef<Row> => ({
  id,
  header,
  meta: { numeric: true },
  cell: ({ row }) => formatNumber(row.original[id]),
});
const columns: ColumnDef<Row>[] = [
  { id: 'name', header: 'Name', cell: ({ row }) => row.original.name },
  count('orders', 'Sold'),
  count('installed', 'Installed'),
  count('paid', 'Paid'),
  count('missing', 'Missing'),
  count('clawedBack', 'Clawed back'),
  {
    id: 'rate',
    header: 'Paid of installed',
    cell: ({ row }) => {
      const { paidRate } = row.original;
      return (
        <div className="flex items-center gap-2.5">
          <span className="h-1.5 w-28 overflow-hidden rounded-full bg-line" aria-hidden>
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

function Breakdown({ range }: { range: Range }) {
  const [by, setBy] = useState<(typeof GROUPINGS)[number][0]>('agent');
  const query = useApi(api.reports.breakdown, { query: { ...range, by } });
  return (
    <Panel
      title="Who and what brings paid orders"
      flush
      actions={
        <SelectField
          compact
          label="Group"
          className="w-36"
          options={GROUPINGS}
          value={by}
          onChange={(event) => setBy(event.target.value as typeof by)}
        />
      }
    >
      <DataTable
        label="Orders by group"
        query={query}
        columns={columns}
        empty={<Empty title="No orders in this period" />}
      />
    </Panel>
  );
}
