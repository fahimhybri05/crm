'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { addMonths } from '@crm/domain';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useMemo } from 'react';
import { DataTable } from '@/components/data-table';
import { Panel, ViewportPage } from '@/components/page';
import { Empty, Tag } from '@/components/ui/feedback';
import { useApi } from '@/lib/api';
import { formatNumber } from '@/lib/format';
import { formatMonth, Money, MonthNavigator, useMonth } from './agent-pay-parts';

type Row = ResponseOf<typeof api.commission.dealerReport>['items'][number];

const MONTHS_SHOWN = 12;

const money = (id: keyof Row & `${string}Cents`, header: string, strong = false) =>
  ({
    id,
    header,
    accessorFn: (row) => row[id],
    meta: { numeric: true },
    cell: ({ row }) => <Money cents={row.original[id]} strong={strong} />,
  }) satisfies ColumnDef<Row>;

/** Dealer P&L: twelve months of dealer commission, agent payouts and what the dealer keeps. */
export function DealerPnlPage() {
  const { month, current, previous, next, setMonth } = useMonth();
  const from = addMonths(month, -(MONTHS_SHOWN - 1));
  const query = useApi(api.commission.dealerReport, { query: { from, to: month } });
  const rows = useMemo(() => [...(query.data?.items ?? [])].reverse(), [query.data]);

  const columns = useMemo<ColumnDef<Row>[]>(
    () => [
      {
        id: 'month',
        header: 'Month',
        accessorFn: (row) => row.month,
        meta: { hideable: false },
        cell: ({ row: { original } }) => (
          <Link
            href={`/commission/month?month=${original.month}`}
            className="font-semibold hover:text-primary hover:underline"
          >
            {formatMonth(original.month)}
          </Link>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (row) => row.status,
        cell: ({ row: { original } }) =>
          original.status === 'closed' ? <Tag tone="good">Closed</Tag> : <Tag>Open</Tag>,
      },
      {
        id: 'tier',
        header: 'Tier',
        accessorFn: (row) => row.tier,
        meta: { numeric: true },
        cell: ({ row: { original } }) => (
          <span className="tabular-nums">
            {original.tier}
            <span className="ml-1 text-xs text-muted">
              {original.tierIsFinal ? 'final' : 'provisional'}
            </span>
          </span>
        ),
      },
      {
        id: 'installs',
        header: 'Installs',
        accessorFn: (row) => row.installCount,
        meta: { numeric: true },
        cell: ({ getValue }) => (
          <span className="tabular-nums">{formatNumber(getValue<number>())}</span>
        ),
      },
      money('dealerCents', 'Dealer earns'),
      money('agentCents', 'Agents earn'),
      money('keptCents', 'Dealer keeps', true),
      money('clawbackCents', 'Clawbacks'),
      money('paidCents', 'Paid to agents'),
      {
        id: 'missing',
        header: 'Lines at $0',
        accessorFn: (row) => row.rateMissingLines,
        meta: { numeric: true },
        cell: ({ getValue }) =>
          getValue<number>() > 0 ? (
            <Tag tone="warning">{formatNumber(getValue<number>())}</Tag>
          ) : (
            <span className="text-muted">0</span>
          ),
      },
    ],
    [],
  );

  return (
    <ViewportPage>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div className="grid gap-0.5">
          <h1>Dealer P&amp;L</h1>
          <p className="max-w-prose text-xs text-muted">
            Twelve months to {formatMonth(month)}. Open months are provisional: their tier and
            amounts can still change.
          </p>
        </div>
        <MonthNavigator
          month={month}
          current={current}
          previous={previous}
          next={next}
          onChange={setMonth}
        />
      </header>
      <Panel flush fillHeight>
        <DataTable
          fillHeight
          title="By month"
          label="Dealer P&L by month"
          gridId="dealer-pnl"
          query={{
            data: query.data && { items: rows },
            error: query.error,
            isPending: query.isPending,
            isPlaceholderData: query.isPlaceholderData,
            isFetching: query.isFetching,
            refetch: query.refetch,
          }}
          columns={columns}
          getRowId={(row) => row.month}
          empty={<Empty illustration="no-data" title="No commission in these months" />}
        />
      </Panel>
    </ViewportPage>
  );
}
