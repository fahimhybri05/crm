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
import { usePaginatedApi, useApi } from '@/lib/api';
import { formatDate, formatMoney, humanize } from '@/lib/format';
import { useSession } from '@/lib/session';
import {
  AdjustmentDialog,
  formatMonth,
  formatShortMonth,
  Money,
  MonthField,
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

const money = (id: keyof MonthRow & `${string}Cents`, header: string, strong = false) =>
  ({
    id,
    header,
    accessorFn: (row) => row[id],
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => <Money cents={row.original[id]} strong={strong} />,
  }) satisfies ColumnDef<MonthRow>;

export function AgentStatementPage({ id }: { id: string }) {
  const { can } = useSession();
  const { month, current, setMonth } = useMonth();
  const from = addMonths(month, -(MONTHS_SHOWN - 1));
  const query = useApi(api.agentPay.statement, {
    params: { id },
    query: { from, to: month },
  });
  const agent = query.data?.agent;
  const selected = query.data?.months.at(-1);

  const columns = useMemo<ColumnDef<MonthRow>[]>(
    () => [
      {
        id: 'month',
        header: 'Month',
        accessorFn: (row) => row.month,
        meta: { hideable: false },
        cell: ({ row }) => formatMonth(row.original.month),
      },
      money('openingCents', 'Brought forward'),
      money('earnedCents', 'Earned'),
      money('clawbackCents', 'Clawed back'),
      money('adjustmentCents', 'Adjustments'),
      money('paidCents', 'Paid'),
      money('closingCents', 'Payable', true),
    ],
    [],
  );

  if (query.error) {
    return (
      <Page title="Agent pay" back={{ href: '/agent-pay', label: 'Agent pay' }}>
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      </Page>
    );
  }
  if (!agent || !selected || !query.data) return <Loading />;

  return (
    <Page
      title={agent.displayName}
      about={`Pay for the ${MONTHS_SHOWN} months up to ${formatMonth(month)}. Each month starts with what was still owed at the end of the month before.`}
      back={{ href: `/agent-pay?month=${month}`, label: 'Agent pay' }}
      actions={
        can('commission.pay') && (
          <>
            <AdjustmentDialog agentId={agent.id} agentName={agent.displayName} month={month} />
            <PaymentDialog agentId={agent.id} agentName={agent.displayName} />
          </>
        )
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <MonthField month={month} max={current} onChange={setMonth} />
        <p className="text-right">
          <span className="block text-sm text-muted">
            Payable at the end of {formatMonth(month)}
          </span>
          <span className="text-3xl font-semibold tabular-nums">
            {formatMoney(selected.closingCents)}
          </span>
        </p>
      </div>

      <Panel title="Earned and paid by month">
        <EarnedPaidChart months={query.data.months} />
      </Panel>

      <Panel flush>
        <DataTable
          title="Months"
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
    return <Empty title="Nothing earned or paid in these months" />;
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
        meta: { hideable: false },
        cell: ({ row }) => (
          <Tag tone={KIND_TONE[row.original.kind]}>{humanize(row.original.kind)}</Tag>
        ),
      },
      {
        id: 'amount',
        header: 'Amount',
        accessorFn: (row) => row.amountCents,
        meta: { numeric: true },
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
        maxHeight="32rem"
        empty={<Empty title="No entries in this month" />}
      />
    </Panel>
  );
}
