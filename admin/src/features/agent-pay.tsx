'use client';

import { api, toHttpRequest, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';
import { DataTable } from '@/components/data-table';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty, ErrorNotice, Notice } from '@/components/ui/feedback';
import { useApi } from '@/lib/api';
import { formatDate, formatMoney, formatNumber, plural } from '@/lib/format';
import { useSession } from '@/lib/session';
import { formatMonth, Money, MonthField, useMonth } from './agent-pay-parts';

type Row = ResponseOf<typeof api.agentPay.summary>['items'][number];
type Waiting = ResponseOf<typeof api.agentPay.waiting>['items'][number];

const money = (
  id: keyof Row & `${string}Cents`,
  header: string,
  strong = false,
): ColumnDef<Row> => ({
  id,
  header,
  accessorFn: (row) => row[id],
  meta: { numeric: true, filterVariant: 'number' },
  cell: ({ row }) => <Money cents={row.original[id]} strong={strong} />,
});

export function AgentPayPage() {
  const { can } = useSession();
  const { month, current, setMonth, previous, next } = useMonth();
  const query = useApi(api.agentPay.summary, { query: { month } });
  const totals = query.data?.totals;

  const columns = useMemo<ColumnDef<Row>[]>(
    () => [
      {
        id: 'agent',
        header: 'Agent',
        accessorFn: (row) => `${row.agent.displayName} ${row.agent.code}`,
        meta: { hideable: false, filterVariant: 'text' },
        cell: ({ row: { original } }) => (
          <Link
            href={`/agent-pay/${original.agent.id}?month=${month}`}
            className="font-semibold text-primary hover:underline"
          >
            {original.agent.displayName}
            {!original.agent.active && <span className="ml-2 text-muted">(inactive)</span>}
          </Link>
        ),
      },
      {
        id: 'earnedOrders',
        header: 'Orders',
        accessorFn: (row) => row.earnedOrders,
        meta: { numeric: true, filterVariant: 'number' },
        cell: ({ row }) => formatNumber(row.original.earnedOrders),
      },
      money('openingCents', 'Brought forward'),
      money('earnedCents', 'Earned'),
      money('clawbackCents', 'Clawed back'),
      money('adjustmentCents', 'Adjustments'),
      money('paidCents', 'Paid'),
      money('closingCents', 'Payable', true),
    ],
    [month],
  );

  return (
    <Page
      title="Agent pay"
      about="What each agent earned, was paid and is still owed. An order earns in the month it was installed."
      actions={
        <>
          {can('payouts.view') && (
            <Button asChild variant="secondary">
              <Link href="/agent-pay/rates">Rates</Link>
            </Button>
          )}
          {can('reports.export') && (
            <Button asChild variant="secondary">
              <a
                href={`/api/v1${toHttpRequest(api.agentPay.export, { query: { month } }).url}`}
                download
              >
                <Download aria-hidden />
                Export CSV
              </a>
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-wrap items-end gap-2">
        <Button aria-label="Previous month" onClick={() => setMonth(previous)}>
          <ChevronLeft aria-hidden />
        </Button>
        <MonthField month={month} max={current} onChange={setMonth} />
        <Button aria-label="Next month" disabled={month >= current} onClick={() => setMonth(next)}>
          <ChevronRight aria-hidden />
        </Button>
      </div>

      {totals && (
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {(
            [
              ['Earned', totals.earnedCents],
              ['Clawed back', totals.clawbackCents],
              ['Paid', totals.paidCents],
              ['Payable at month end', totals.closingCents],
            ] as const
          ).map(([label, cents]) => (
            <div key={label} className="rounded-xl border bg-surface px-4 py-3">
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{formatMoney(cents)}</dd>
            </div>
          ))}
        </dl>
      )}

      {query.data && query.data.waitingOrders > 0 && (
        <Notice>
          {plural(query.data.waitingOrders, 'installed order')} earn nothing yet because a product
          has no rate. They are listed below.{' '}
          {can('commission.rates') && (
            <Link href="/agent-pay/rates" className="font-semibold underline">
              Set the rates
            </Link>
          )}
        </Notice>
      )}

      <Panel flush>
        <DataTable
          title={formatMonth(month)}
          label={`Agent pay for ${formatMonth(month)}`}
          gridId="agent-pay"
          query={{
            data: query.data && { items: query.data.items },
            error: query.error,
            isPending: query.isPending,
            isPlaceholderData: query.isPlaceholderData,
            isFetching: query.isFetching,
            refetch: query.refetch,
          }}
          columns={columns}
          getRowId={(row) => row.agent.id}
          empty={<Empty title="No agents yet">Add agents on the Agents and sources page.</Empty>}
        />
      </Panel>

      {query.data && query.data.waitingOrders > 0 && <WaitingOrders />}
    </Page>
  );
}

function WaitingOrders() {
  const query = useApi(api.agentPay.waiting, { query: { limit: 100 } });
  const columns = useMemo<ColumnDef<Waiting>[]>(
    () => [
      {
        id: 'order',
        header: 'Order',
        accessorFn: (row) => `${row.customerName} ${row.orderNumber ?? ''}`,
        meta: { hideable: false, filterVariant: 'text' },
        cell: ({ row: { original } }) => (
          <Link
            href={`/orders/${original.id}`}
            className="font-semibold text-primary hover:underline"
          >
            {original.customerName}
            {original.orderNumber && (
              <div className="font-normal text-muted">{original.orderNumber}</div>
            )}
          </Link>
        ),
      },
      {
        id: 'agent',
        header: 'Agent',
        accessorFn: (row) => row.agent.displayName,
        meta: { filterVariant: 'text' },
      },
      {
        id: 'installDate',
        header: 'Installed',
        accessorFn: (row) => row.installDate,
        cell: ({ row }) => formatDate(row.original.installDate),
      },
      {
        id: 'missing',
        header: 'Products without a rate',
        accessorFn: (row) => row.missingProducts.map((p) => p.name).join(', '),
        meta: { filterVariant: 'text' },
        cell: ({ row }) =>
          row.original.missingProducts.map((p) => p.name).join(', ') ||
          'Being calculated; check again in a minute',
      },
    ],
    [],
  );
  if (query.error) return <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />;
  return (
    <Panel flush>
      <DataTable
        title="Waiting for a rate"
        subtitle={query.data?.nextCursor ? 'The 100 most recent are shown.' : undefined}
        label="Installed orders waiting for a rate"
        gridId="agent-pay-waiting"
        query={query}
        columns={columns}
        empty={<Empty title="Every installed order has earned" />}
      />
    </Panel>
  );
}
