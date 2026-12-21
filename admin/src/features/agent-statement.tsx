'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { addMonths } from '@crm/domain';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useCallback, useMemo } from 'react';
import type { ChartColors, ChartOption } from '@/components/chart';
import { DataTable } from '@/components/data-table';
import { LazyChart } from '@/components/lazy-chart';
import { Page, Panel } from '@/components/page';
import { Empty, ErrorNotice, Loading, Tag, type Tone } from '@/components/ui/feedback';
import { useApi, usePaginatedApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDate, formatMoney, humanize } from '@/lib/format';
import { useSession } from '@/lib/session';
import {
  AdjustmentDialog,
  formatMonth,
  formatShortMonth,
  Money,
  MonthNavigator,
  PaymentDialog,
  useMonth,
} from './agent-pay-parts';

type MonthRow = ResponseOf<typeof api.agentPay.statement>['months'][number];
type Entry = ResponseOf<typeof api.agentPay.entries>['items'][number];

const MONTHS_SHOWN = 12;
const KIND_TONE: Readonly<Record<Entry['kind'], Tone>> = {
  earned: 'good',
  clawback: 'critical',
  adjustment: 'warning',
  payment: 'neutral',
};

const money = (
  id: keyof MonthRow & `${string}Cents`,
  header: string,
  options: { strong?: boolean; warnPositive?: boolean; showSign?: boolean } = {},
) =>
  ({
    id,
    header,
    accessorFn: (row) => row[id],
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => (
      <Money
        cents={row.original[id]}
        strong={options.strong}
        warnPositive={options.warnPositive}
        showSign={options.showSign}
      />
    ),
  }) satisfies ColumnDef<MonthRow>;

export function AgentStatementPage({ id }: { id: string }) {
  const { can } = useSession();
  const { month, current, setMonth, previous, next } = useMonth();
  const from = addMonths(month, -(MONTHS_SHOWN - 1));
  const query = useApi(api.agentPay.statement, {
    params: { id },
    query: { from, to: month },
  });
  const agent = query.data?.agent;
  const selected = query.data?.months.at(-1);
  // An agent reads only their own statement and has no list of agents to go back to.
  const seesAllAgents = can('payouts.view');

  const columns = useMemo<ColumnDef<MonthRow>[]>(
    () => [
      {
        id: 'month',
        header: 'Month',
        accessorFn: (row) => row.month,
        meta: { hideable: false },
        cell: ({ row }) => (
          <span className={cn(row.original.month === month && 'font-semibold text-primary')}>
            {formatMonth(row.original.month)}
          </span>
        ),
      },
      money('openingCents', 'Brought forward'),
      money('earnedCents', 'Earned'),
      money('clawbackCents', 'Clawed back', { warnPositive: true }),
      money('adjustmentCents', 'Adjustments', { showSign: true }),
      money('paidCents', 'Paid'),
      money('closingCents', 'Payable', { strong: true }),
      {
        id: 'payout',
        header: 'Month payout',
        accessorFn: (row) => row.payout?.paidOn ?? '',
        cell: ({ row }) =>
          row.original.payout ? (
            <span className="whitespace-nowrap">
              <Money cents={row.original.payout.paidCents} /> paid on{' '}
              {formatDate(row.original.payout.paidOn)}
            </span>
          ) : row.original.earnedCents !== 0 || row.original.clawbackCents !== 0 ? (
            <span className="text-muted">Not paid</span>
          ) : (
            <span className="text-muted" aria-label="Nothing earned this month">
              —
            </span>
          ),
      },
    ],
    [month],
  );

  if (query.error) {
    return (
      <Page
        title="Agent pay"
        back={seesAllAgents ? { href: '/agent-pay', label: 'Agent pay' } : undefined}
      >
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      </Page>
    );
  }
  if (!agent || !selected || !query.data) return <Loading />;

  return (
    <Page
      title={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>{agent.displayName}</span>
          {!agent.active && <Tag tone="neutral">Inactive</Tag>}
        </span>
      }
      about={`Pay for the ${MONTHS_SHOWN} months up to ${formatMonth(month)}. Each month starts with what was still owed at the end of the month before.`}
      back={seesAllAgents ? { href: `/agent-pay?month=${month}`, label: 'Agent pay' } : undefined}
      actions={
        can('commission.pay') && (
          <>
            <AdjustmentDialog agentId={agent.id} agentName={agent.displayName} month={month} />
            <PaymentDialog
              agentId={agent.id}
              agentName={agent.displayName}
              defaultAmountCents={selected.closingCents > 0 ? selected.closingCents : undefined}
            />
          </>
        )
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthNavigator
          month={month}
          current={current}
          previous={previous}
          next={next}
          onChange={setMonth}
        />
        <span className="text-sm text-muted">
          Showing 12 months ending <strong className="text-ink">{formatMonth(month)}</strong>
        </span>
      </div>

      <dl
        className={cn(
          'glass-panel grid grid-cols-2 gap-px overflow-hidden rounded-[22px] border bg-line/70 md:grid-cols-5',
          query.isPlaceholderData && 'opacity-70 transition-opacity',
        )}
      >
        <div className="grid content-start gap-0.5 bg-surface/75 px-4 py-3 md:px-5 md:py-3.5">
          <dt className="text-xs font-medium text-muted">Brought forward</dt>
          <dd
            className={cn(
              'text-xl font-semibold tracking-tight tabular-nums',
              selected.openingCents < 0
                ? 'text-critical'
                : selected.openingCents === 0 && 'text-muted',
            )}
          >
            {formatMoney(selected.openingCents)}
          </dd>
        </div>

        <div className="grid content-start gap-0.5 bg-surface/75 px-4 py-3 md:px-5 md:py-3.5">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <span className="size-2 rounded-full bg-service" aria-hidden />
            Earned
          </dt>
          <dd className="text-xl font-semibold tracking-tight tabular-nums">
            {formatMoney(selected.earnedCents)}
          </dd>
        </div>

        <div className="grid content-start gap-0.5 bg-surface/75 px-4 py-3 md:px-5 md:py-3.5">
          <dt className="text-xs font-medium text-muted">Clawed back</dt>
          <dd
            className={cn(
              'text-xl font-semibold tracking-tight tabular-nums',
              selected.clawbackCents > 0 ? 'text-critical' : 'text-muted',
            )}
          >
            {formatMoney(selected.clawbackCents)}
          </dd>
          {selected.adjustmentCents !== 0 && (
            <dd className="text-xs text-muted">
              Adj. {selected.adjustmentCents > 0 ? '+' : ''}
              {formatMoney(selected.adjustmentCents)}
            </dd>
          )}
        </div>

        <div className="grid content-start gap-0.5 bg-surface/75 px-4 py-3 md:px-5 md:py-3.5">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <span className="size-2 rounded-full bg-commission" aria-hidden />
            Paid
          </dt>
          <dd className="text-xl font-semibold tracking-tight tabular-nums">
            {formatMoney(selected.paidCents)}
          </dd>
        </div>

        <div className="col-span-2 grid content-start gap-0.5 bg-selected/40 px-4 py-3 md:col-span-1 md:px-5 md:py-3.5">
          <dt className="text-xs font-medium text-muted">Payable at month end</dt>
          <dd
            className={cn(
              'text-xl font-semibold tracking-tight tabular-nums',
              selected.closingCents > 0
                ? 'text-primary'
                : selected.closingCents < 0
                  ? 'text-critical'
                  : 'text-good',
            )}
          >
            {formatMoney(selected.closingCents)}
          </dd>
          <dd className="text-xs text-muted">{formatMonth(month)}</dd>
        </div>
      </dl>

      <Panel title="Earned and paid by month">
        <EarnedPaidChart months={query.data.months} />
      </Panel>

      <Panel flush>
        <DataTable
          title="Months"
          subtitle="Click a month to inspect its entries below."
          label={`${agent.displayName}'s pay by month`}
          gridId="agent-statement"
          query={{
            data: { items: [...query.data.months].reverse() },
            error: null,
            isPending: false,
            isPlaceholderData: query.isPlaceholderData,
            isFetching: query.isFetching,
            refetch: query.refetch,
          }}
          columns={columns}
          getRowId={(row) => row.month}
          activeRowId={month}
          onRowClick={(row) => setMonth(row.month)}
          enableColumnFilters={false}
          empty={<Empty title="No months" />}
        />
      </Panel>

      <Entries agentId={agent.id} month={month} />
    </Page>
  );
}

/** Two series on one money axis; the table above carries the exact values. */
function EarnedPaidChart({ months }: { months: readonly MonthRow[] }) {
  const option = useCallback(
    (colors: ChartColors): ChartOption => ({
      grid: { left: 0, right: 8, top: 36, bottom: 0, containLabel: true },
      legend: { top: 0, left: 0, textStyle: { color: colors.ink } },
      tooltip: {
        trigger: 'axis',
        backgroundColor: colors.surface,
        borderColor: colors.line,
        textStyle: { color: colors.ink },
        valueFormatter: (value) => formatMoney(Number(value) * 100),
      },
      xAxis: {
        type: 'category',
        data: months.map((m) => formatShortMonth(m.month)),
        axisLine: { lineStyle: { color: colors.line } },
        axisTick: { show: false },
        axisLabel: { color: colors.muted },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: colors.line } },
        axisLabel: { color: colors.muted, formatter: (value: number) => `$${value}` },
      },
      series: [
        {
          name: 'Earned less clawbacks',
          type: 'bar',
          barMaxWidth: 18,
          barGap: '15%',
          itemStyle: { color: colors.service, borderRadius: [4, 4, 0, 0] },
          data: months.map((m) => (m.earnedCents - m.clawbackCents) / 100),
        },
        {
          name: 'Paid',
          type: 'bar',
          barMaxWidth: 18,
          itemStyle: { color: colors.commission, borderRadius: [4, 4, 0, 0] },
          data: months.map((m) => m.paidCents / 100),
        },
      ],
    }),
    [months],
  );
  if (months.every((m) => m.earnedCents === 0 && m.paidCents === 0 && m.clawbackCents === 0)) {
    return (
      <Empty
        illustration="no-chart-data"
        size="compact"
        title="Nothing earned or paid in these months"
      />
    );
  }
  return (
    <LazyChart
      height={240}
      label="Earned, after clawbacks, and paid in each month"
      option={option}
    />
  );
}

function Entries({ agentId, month }: { agentId: string; month: string }) {
  const filterKey = `${agentId}:${month}`;
  const paged = usePaginatedApi(
    api.agentPay.entries,
    { params: { id: agentId }, query: { month, limit: 50 } },
    { filterKey },
  );
  const columns = useMemo<ColumnDef<Entry>[]>(
    () => [
      {
        id: 'kind',
        header: 'Entry',
        accessorFn: (row) => humanize(row.kind),
        meta: {
          hideable: false,
          filterVariant: 'multiSelect',
          filterOptions: [
            ['Earned', 'Earned'],
            ['Clawback', 'Clawback'],
            ['Adjustment', 'Adjustment'],
            ['Payment', 'Payment'],
          ] as const,
        },
        cell: ({ row }) => (
          <Tag tone={KIND_TONE[row.original.kind]}>{humanize(row.original.kind)}</Tag>
        ),
      },
      {
        id: 'amount',
        header: 'Amount',
        accessorFn: (row) => row.amountCents,
        meta: { numeric: true, filterVariant: 'number' },
        cell: ({ row }) => <Money cents={row.original.amountCents} strong />,
      },
      {
        id: 'occurredOn',
        header: 'Date',
        accessorFn: (row) => row.occurredOn,
        cell: ({ row }) => formatDate(row.original.occurredOn),
      },
      {
        id: 'details',
        header: 'Details',
        accessorFn: (row) => row.order?.customerName ?? row.reason ?? '',
        meta: { filterVariant: 'text', minWidth: '16rem' },
        cell: ({ row: { original } }) => (
          <div className="grid gap-0.5">
            {original.order && (
              <Link
                href={`/orders/${original.order.id}`}
                className="font-semibold text-primary hover:underline"
              >
                {original.order.customerName}
                {original.order.orderNumber && ` (${original.order.orderNumber})`}
              </Link>
            )}
            {original.detail && (
              <span className="text-sm text-muted">
                {original.detail
                  .map(
                    (line) =>
                      `${line.productCode} ${line.quantity} × ${formatMoney(line.rateCents)}`,
                  )
                  .join(', ')}
              </span>
            )}
            {[original.method, original.reference].filter(Boolean).length > 0 && (
              <span className="text-sm">
                {[original.method, original.reference].filter(Boolean).join(', ')}
              </span>
            )}
            {original.reason && <span className="text-sm text-muted">{original.reason}</span>}
          </div>
        ),
      },
      {
        id: 'createdBy',
        header: 'Recorded by',
        accessorFn: (row) => row.createdBy,
      },
    ],
    [],
  );
  return (
    <Panel flush>
      <DataTable
        title={`Entries in ${formatMonth(month)}`}
        label={`Pay entries in ${formatMonth(month)}`}
        gridId="agent-pay-entries"
        query={paged.query}
        pages={paged.pages}
        infinite={paged.infinite}
        paginationMode={paged.paginationMode}
        onPaginationModeChange={paged.setPaginationMode}
        scrollResetKey={paged.scrollResetKey}
        columns={columns}
        maxHeight="max-h-[32rem]"
        empty={<Empty illustration="no-data" title="No entries in this month" />}
      />
    </Panel>
  );
}
