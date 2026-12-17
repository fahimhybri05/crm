'use client';

import { api, toHttpRequest, type ResponseOf } from '@crm/contracts';
import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowUpRight, Download } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { DataTable, type GridSegmentGroup, type GridSelection } from '@/components/data-table';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Notice, Tag, type Tone } from '@/components/ui/feedback';
import { TextArea, TextField } from '@/components/ui/field';
import { callApi, newIdempotencyKey, useApi, usePaginatedApi } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDate, formatMoney, formatNumber, plural } from '@/lib/format';
import { useSession } from '@/lib/session';
import {
  AdjustmentModal,
  formatMonth,
  Money,
  MonthNavigator,
  PaymentModal,
  useMonth,
} from './agent-pay-parts';

type Row = ResponseOf<typeof api.agentPay.summary>['items'][number];
type Waiting = ResponseOf<typeof api.agentPay.waiting>['items'][number];
type BalanceStatus = 'Payable' | 'Settled' | 'Overpaid' | 'No activity';
type Tab = 'all' | 'due' | 'settled' | 'waiting';

const STATUS_TONE: Readonly<Record<BalanceStatus, Tone>> = {
  Payable: 'warning',
  Settled: 'good',
  Overpaid: 'critical',
  'No activity': 'neutral',
};

const hasActivity = (row: Row): boolean =>
  row.earnedOrders > 0 ||
  row.openingCents !== 0 ||
  row.earnedCents !== 0 ||
  row.clawbackCents !== 0 ||
  row.adjustmentCents !== 0 ||
  row.paidCents !== 0 ||
  row.closingCents !== 0;

function balanceStatus(row: Row): BalanceStatus {
  if (row.closingCents > 0) return 'Payable';
  if (row.closingCents < 0) return 'Overpaid';
  return hasActivity(row) ? 'Settled' : 'No activity';
}

const money = (
  id: keyof Row & `${string}Cents`,
  header: string,
  options: { strong?: boolean; warnPositive?: boolean; showSign?: boolean } = {},
): ColumnDef<Row> => ({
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
});

export function AgentPayPage() {
  const router = useRouter();
  const { can } = useSession();
  const canPay = can('commission.pay');
  const { month, current, setMonth, previous, next } = useMonth();
  const query = useApi(api.agentPay.summary, { query: { month } });
  const [tab, setTab] = useState<Tab>('all');
  const [payTarget, setPayTarget] = useState<Row | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<Row | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchOpen, setBatchOpen] = useState(false);

  const changeMonth = (nextMonth: string) => {
    setSelectedIds(new Set());
    setMonth(nextMonth);
  };

  const items = useMemo(() => query.data?.items ?? [], [query.data?.items]);
  const totals = query.data?.totals;
  const waitingOrders = query.data?.waitingOrders ?? 0;
  const activeTab: Tab = tab === 'waiting' && waitingOrders === 0 ? 'all' : tab;

  const stats = useMemo(() => {
    let dueCount = 0;
    let settledCount = 0;
    let paidCount = 0;
    let totalOrders = 0;
    for (const row of items) {
      if (row.closingCents > 0) dueCount += 1;
      else if (row.closingCents === 0 && hasActivity(row)) settledCount += 1;
      if (row.paidCents > 0) paidCount += 1;
      totalOrders += row.earnedOrders;
    }
    return { dueCount, settledCount, paidCount, totalOrders };
  }, [items]);

  const filteredItems = useMemo(() => {
    if (activeTab === 'due') return items.filter((row) => row.closingCents > 0);
    if (activeTab === 'settled') {
      return items.filter((row) => row.closingCents === 0 && hasActivity(row));
    }
    return items;
  }, [activeTab, items]);

  const segments = useMemo<GridSegmentGroup>(
    () => ({
      label: 'Agent pay views',
      value: activeTab,
      onChange: (value) => setTab(value as Tab),
      items: [
        { value: 'all', label: `All (${formatNumber(items.length)})` },
        { value: 'due', label: `Payable (${formatNumber(stats.dueCount)})` },
        { value: 'settled', label: `Settled (${formatNumber(stats.settledCount)})` },
        ...(waitingOrders > 0
          ? [{ value: 'waiting', label: `Waiting (${formatNumber(waitingOrders)})` }]
          : []),
      ],
    }),
    [activeTab, items.length, stats.dueCount, stats.settledCount, waitingOrders],
  );

  const columns = useMemo<ColumnDef<Row>[]>(
    () => [
      {
        id: 'agent',
        header: 'Agent',
        accessorFn: (row) => `${row.agent.displayName} ${row.agent.code}`,
        meta: { hideable: false, filterVariant: 'text', minWidth: '11rem' },
        cell: ({ row: { original } }) => (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <Link
              href={`/agent-pay/${original.agent.id}?month=${month}`}
              className="font-semibold text-primary hover:underline"
            >
              {original.agent.displayName}
            </Link>
            {original.agent.code !== original.agent.displayName && (
              <span className="text-xs text-muted">{original.agent.code}</span>
            )}
            {!original.agent.active && <Tag tone="neutral">Inactive</Tag>}
          </div>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (row) => balanceStatus(row),
        meta: {
          filterVariant: 'multiSelect',
          filterOptions: [
            ['Payable', 'Payable'],
            ['Settled', 'Settled'],
            ['Overpaid', 'Overpaid'],
            ['No activity', 'No activity'],
          ] as const,
        },
        cell: ({ row: { original } }) => {
          const status = balanceStatus(original);
          return <Tag tone={STATUS_TONE[status]}>{status}</Tag>;
        },
      },
      {
        id: 'earnedOrders',
        header: 'Orders',
        accessorFn: (row) => row.earnedOrders,
        meta: { numeric: true, filterVariant: 'number' },
        cell: ({ row }) => (
          <span className={cn('tabular-nums', row.original.earnedOrders === 0 && 'text-muted')}>
            {formatNumber(row.original.earnedOrders)}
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
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        meta: { hideable: false, pinned: 'right' },
        cell: ({ row: { original } }) => (
          <div className="flex items-center justify-end gap-1">
            {canPay && (
              <>
                <Button
                  variant={original.closingCents > 0 ? 'primary' : 'secondary'}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setPayTarget(original)}
                >
                  Pay
                </Button>
                <Button
                  variant="quiet"
                  className="h-7 px-2 text-xs"
                  onClick={() => setAdjustTarget(original)}
                >
                  Adjust
                </Button>
              </>
            )}
            <Link
              href={`/agent-pay/${original.agent.id}?month=${month}`}
              aria-label="Open statement"
              title="Open statement"
              className="inline-flex size-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-ground hover:text-primary"
            >
              <ArrowUpRight className="size-4" aria-hidden />
            </Link>
          </div>
        ),
      },
    ],
    [canPay, month],
  );

  const netDueCents = totals
    ? totals.openingCents + totals.earnedCents - totals.clawbackCents + totals.adjustmentCents
    : 0;
  const paidPct =
    totals && netDueCents > 0
      ? Math.min(100, Math.max(0, Math.round((totals.paidCents / netDueCents) * 100)))
      : 0;

  return (
    <ViewportPage>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div className="grid gap-0.5">
          <h1>Agent pay</h1>
          <p className="text-xs text-muted">
            {formatMonth(month)}
            {query.data &&
              ` · ${plural(items.length, 'agent')}${stats.dueCount > 0 ? ` · ${stats.dueCount} payable` : ' · All settled'}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <MonthNavigator
            month={month}
            current={current}
            previous={previous}
            next={next}
            onChange={changeMonth}
          />
          {can('payouts.view') && (
            <Button asChild variant="secondary">
              <Link href="/agent-pay/rates">
                <span>Rates</span>
                {waitingOrders > 0 && (
                  <span className="rounded-full bg-warning-wash px-1.5 py-0.5 text-[11px] leading-none font-semibold text-warning">
                    {formatNumber(waitingOrders)}
                  </span>
                )}
              </Link>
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
        </div>
      </header>

      {query.error && !query.data ? (
        <div className="shrink-0">
          <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
        </div>
      ) : query.isPending && !totals ? (
        <div
          aria-hidden
          className="glass-panel grid shrink-0 grid-cols-2 gap-px overflow-hidden rounded-[22px] border bg-line/70 lg:grid-cols-4"
        >
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="grid gap-1.5 bg-surface/75 px-4 py-3 md:px-5 md:py-3.5">
              <div className="h-3.5 w-24 animate-pulse rounded bg-ground" />
              <div className="h-7 w-28 animate-pulse rounded bg-ground" />
              <div className="h-3 w-32 animate-pulse rounded bg-ground" />
            </div>
          ))}
        </div>
      ) : (
        totals && (
          <dl
            className={cn(
              'glass-panel grid shrink-0 grid-cols-2 gap-px overflow-hidden rounded-[22px] border bg-line/70 lg:grid-cols-4',
              query.isPlaceholderData && 'opacity-70 transition-opacity',
            )}
          >
            <div className="grid content-start gap-0.5 bg-surface/75 px-4 py-3 md:px-5 md:py-3.5">
              <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
                <span className="size-2 rounded-full bg-service" aria-hidden />
                Earned
              </dt>
              <dd className="text-xl font-semibold tracking-tight tabular-nums md:text-2xl">
                {formatMoney(totals.earnedCents)}
              </dd>
              <dd className="text-xs text-muted">
                {plural(stats.totalOrders, 'installed order')}
                {totals.openingCents !== 0 && ` · B/F ${formatMoney(totals.openingCents)}`}
              </dd>
            </div>

            <div className="grid content-start gap-0.5 bg-surface/75 px-4 py-3 md:px-5 md:py-3.5">
              <dt className="text-xs font-medium text-muted">Clawed back</dt>
              <dd
                className={cn(
                  'text-xl font-semibold tracking-tight tabular-nums md:text-2xl',
                  totals.clawbackCents > 0 ? 'text-critical' : 'text-muted',
                )}
              >
                {formatMoney(totals.clawbackCents)}
              </dd>
              <dd className="text-xs text-muted">
                {totals.adjustmentCents !== 0
                  ? `Adjustments ${totals.adjustmentCents > 0 ? '+' : ''}${formatMoney(totals.adjustmentCents)}`
                  : 'No adjustments'}
              </dd>
            </div>

            <div className="grid content-start gap-1 bg-surface/75 px-4 py-3 md:px-5 md:py-3.5">
              <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
                <span className="size-2 rounded-full bg-commission" aria-hidden />
                Paid
              </dt>
              <dd className="text-xl font-semibold tracking-tight tabular-nums md:text-2xl">
                {formatMoney(totals.paidCents)}
              </dd>
              <dd className="grid gap-1 text-xs text-muted">
                {netDueCents > 0 ? (
                  <>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-ground">
                      <div
                        className="h-full rounded-full bg-commission transition-[width]"
                        style={{ width: `${paidPct}%` }}
                      />
                    </div>
                    <span>{paidPct}% of net due</span>
                  </>
                ) : (
                  <span>{plural(stats.paidCount, 'agent')} paid</span>
                )}
              </dd>
            </div>

            <div className="grid content-start gap-0.5 bg-selected/40 px-4 py-3 md:px-5 md:py-3.5">
              <dt className="text-xs font-medium text-muted">Payable at month end</dt>
              <dd
                className={cn(
                  'text-xl font-semibold tracking-tight tabular-nums md:text-2xl',
                  totals.closingCents > 0
                    ? 'text-primary'
                    : totals.closingCents < 0
                      ? 'text-critical'
                      : 'text-good',
                )}
              >
                {formatMoney(totals.closingCents)}
              </dd>
              <dd className="text-xs text-muted">
                {stats.dueCount > 0
                  ? `${plural(stats.dueCount, 'agent')} still owed`
                  : totals.closingCents < 0
                    ? 'Overpaid balance'
                    : 'All settled'}
              </dd>
            </div>
          </dl>
        )
      )}

      {waitingOrders > 0 && (
        <Notice className="shrink-0 items-center justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              {waitingOrders === 1
                ? '1 installed order earns nothing yet'
                : `${formatNumber(waitingOrders)} installed orders earn nothing yet`}{' '}
              because a product has no rate.
            </span>
            <span className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setTab(activeTab === 'waiting' ? 'all' : 'waiting')}
                className="font-semibold underline hover:opacity-80"
              >
                {activeTab === 'waiting' ? 'Back to agents' : 'Review orders'}
              </button>
              {can('commission.rates') && (
                <Link href="/agent-pay/rates" className="font-semibold underline hover:opacity-80">
                  Set the rates
                </Link>
              )}
            </span>
          </div>
        </Notice>
      )}

      <Panel flush fillHeight>
        {activeTab === 'waiting' ? (
          <WaitingOrdersTable segments={segments} />
        ) : (
          <DataTable
            fillHeight
            title={formatMonth(month)}
            subtitle="An order earns in the month it was installed. Click a row to open the statement."
            label={`Agent pay for ${formatMonth(month)}`}
            gridId="agent-pay"
            query={{
              data: query.data && { items: filteredItems },
              error: query.error,
              isPending: query.isPending,
              isPlaceholderData: query.isPlaceholderData,
              isFetching: query.isFetching,
              refetch: query.refetch,
            }}
            columns={columns}
            segments={segments}
            getRowId={(row) => row.agent.id}
            onRowClick={(row) => router.push(`/agent-pay/${row.agent.id}?month=${month}`)}
            selection={
              canPay
                ? ({
                    selectedIds,
                    onChange: setSelectedIds,
                    renderBulkBar: (selectedRows) => {
                      const payableRows = selectedRows.filter((row) => row.closingCents > 0);
                      const payableSum = payableRows.reduce(
                        (sum, row) => sum + row.closingCents,
                        0,
                      );
                      return (
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="text-xs text-muted">
                            Combined payable:{' '}
                            <strong className="font-semibold text-ink tabular-nums">
                              {formatMoney(payableSum)}
                            </strong>
                          </span>
                          <Button
                            variant="primary"
                            className="h-8 px-3 text-xs"
                            disabled={payableRows.length === 0}
                            onClick={() => setBatchOpen(true)}
                          >
                            Record batch payments ({formatNumber(payableRows.length)})
                          </Button>
                        </div>
                      );
                    },
                  } satisfies GridSelection<Row>)
                : undefined
            }
            renderFooter={(rows) => {
              const orders = rows.reduce((sum, row) => sum + row.earnedOrders, 0);
              const earned = rows.reduce((sum, row) => sum + row.earnedCents, 0);
              const clawback = rows.reduce((sum, row) => sum + row.clawbackCents, 0);
              const paid = rows.reduce((sum, row) => sum + row.paidCents, 0);
              const payable = rows.reduce((sum, row) => sum + row.closingCents, 0);
              return (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="font-semibold text-muted">
                    Visible total ({formatNumber(rows.length)}{' '}
                    {rows.length === 1 ? 'agent' : 'agents'})
                  </span>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1 tabular-nums">
                    <span>
                      <span className="text-muted">Orders: </span>
                      <strong className="font-semibold">{formatNumber(orders)}</strong>
                    </span>
                    <span>
                      <span className="text-muted">Earned: </span>
                      <strong className="font-semibold">{formatMoney(earned)}</strong>
                    </span>
                    {clawback > 0 && (
                      <span>
                        <span className="text-muted">Clawed back: </span>
                        <strong className="font-semibold text-critical">
                          {formatMoney(clawback)}
                        </strong>
                      </span>
                    )}
                    <span>
                      <span className="text-muted">Paid: </span>
                      <strong className="font-semibold">{formatMoney(paid)}</strong>
                    </span>
                    <span>
                      <span className="text-muted">Payable: </span>
                      <strong
                        className={cn(
                          'font-semibold',
                          payable > 0 ? 'text-primary' : payable < 0 ? 'text-critical' : undefined,
                        )}
                      >
                        {formatMoney(payable)}
                      </strong>
                    </span>
                  </div>
                </div>
              );
            }}
            empty={
              activeTab === 'due' ? (
                <Empty
                  illustration="all-clear"
                  title="No agents are owed money this month"
                  actions={
                    <Button variant="secondary" onClick={() => setTab('all')}>
                      Show all agents
                    </Button>
                  }
                />
              ) : activeTab === 'settled' ? (
                <Empty
                  illustration="no-filter-results"
                  title="No settled agents with activity this month"
                  actions={
                    <Button variant="secondary" onClick={() => setTab('all')}>
                      Show all agents
                    </Button>
                  }
                />
              ) : (
                <Empty
                  illustration="no-data"
                  title="No agents yet"
                  description="Add agents on the Agents and sources page."
                />
              )
            }
          />
        )}
      </Panel>

      {payTarget && (
        <PaymentModal
          agentId={payTarget.agent.id}
          agentName={payTarget.agent.displayName}
          open
          onClose={() => setPayTarget(null)}
          defaultAmountCents={payTarget.closingCents > 0 ? payTarget.closingCents : undefined}
        />
      )}

      {adjustTarget && (
        <AdjustmentModal
          agentId={adjustTarget.agent.id}
          agentName={adjustTarget.agent.displayName}
          month={month}
          open
          onClose={() => setAdjustTarget(null)}
        />
      )}

      {batchOpen && (
        <BatchPaymentModal
          rows={items.filter((row) => selectedIds.has(row.agent.id) && row.closingCents > 0)}
          open
          onClose={() => setBatchOpen(false)}
          onDone={() => {
            setBatchOpen(false);
            setSelectedIds(new Set());
          }}
        />
      )}
    </ViewportPage>
  );
}

function BatchPaymentModal({
  rows,
  open,
  onClose,
  onDone,
}: {
  rows: readonly Row[];
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { today } = useSession();
  const queryClient = useQueryClient();
  const keysRef = useRef<Map<string, string>>(new Map());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const totalCents = rows.reduce((sum, row) => sum + row.closingCents, 0);

  return (
    <Dialog
      title={`Record ${rows.length} agent payment${rows.length === 1 ? '' : 's'}`}
      description={`Total payable across selected agents: ${formatMoney(totalCents)}`}
      open={open}
      onClose={() => {
        if (!pending) {
          setError(null);
          onClose();
        }
      }}
    >
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const read = (name: string) => String(form.get(name) ?? '').trim() || undefined;
          setPending(true);
          setError(null);
          let recorded = 0;
          let failed = 0;
          for (const row of rows) {
            let key = keysRef.current.get(row.agent.id);
            if (!key) {
              key = newIdempotencyKey();
              keysRef.current.set(row.agent.id, key);
            }
            try {
              await callApi(
                api.agentPay.recordPayment,
                {
                  params: { id: row.agent.id },
                  body: {
                    amountCents: row.closingCents,
                    paidOn: read('paidOn') ?? today,
                    ...(read('method') && { method: read('method') }),
                    ...(read('reference') && { reference: read('reference') }),
                    ...(read('note') && { note: read('note') }),
                  },
                },
                { idempotencyKey: key },
              );
              keysRef.current.delete(row.agent.id);
              recorded += 1;
            } catch (err) {
              failed += 1;
              if (err instanceof Error) setError(err);
            }
          }
          setPending(false);
          await queryClient.invalidateQueries({ queryKey: ['agent-pay'] });
          if (recorded > 0) {
            toast.success(`Recorded ${recorded} payment${recorded === 1 ? '' : 's'}`);
          }
          if (failed === 0) {
            onDone();
          } else {
            toast.error(`${failed} payment${failed === 1 ? '' : 's'} failed — retry safely`);
          }
        }}
      >
        <div className="max-h-40 overflow-y-auto rounded-xl border bg-surface-subtle/70 px-3 py-2 text-xs">
          <ul className="grid gap-1">
            {rows.map((row) => (
              <li key={row.agent.id} className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink">{row.agent.displayName}</span>
                <span className="font-semibold tabular-nums text-primary">
                  {formatMoney(row.closingCents)}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <TextField
          label="Paid on"
          name="paidOn"
          type="date"
          max={today}
          defaultValue={today}
          hint="Counts in the month of this date."
          required
        />
        <TextField
          label="Method"
          name="method"
          placeholder="E-transfer, cheque, cash"
          maxLength={50}
        />
        <TextField label="Reference" name="reference" maxLength={191} />
        <TextArea label="Note" name="note" maxLength={2000} />
        <ErrorNotice error={error} />
        <Button type="submit" variant="primary" pending={pending}>
          Record {rows.length} payment{rows.length === 1 ? '' : 's'} ({formatMoney(totalCents)})
        </Button>
      </form>
    </Dialog>
  );
}

function WaitingOrdersTable({ segments }: { segments: GridSegmentGroup }) {
  const router = useRouter();
  const paged = usePaginatedApi(
    api.agentPay.waiting,
    { query: { limit: 50 } },
    { filterKey: 'agent-pay-waiting' },
  );
  const columns = useMemo<ColumnDef<Waiting>[]>(
    () => [
      {
        id: 'order',
        header: 'Order',
        accessorFn: (row) => `${row.customerName} ${row.orderNumber ?? ''}`,
        meta: { hideable: false, filterVariant: 'text', minWidth: '12rem' },
        cell: ({ row: { original } }) => (
          <Link
            href={`/orders/${original.id}`}
            className="font-semibold text-primary hover:underline"
          >
            <span>{original.customerName}</span>
            {original.orderNumber && (
              <div className="text-xs font-normal text-muted">{original.orderNumber}</div>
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
        meta: { filterVariant: 'dateRange' },
        cell: ({ row }) => formatDate(row.original.installDate),
      },
      {
        id: 'missing',
        header: 'Products without a rate',
        accessorFn: (row) => row.missingProducts.map((p) => p.name).join(', '),
        meta: { filterVariant: 'text', minWidth: '16rem' },
        cell: ({ row }) =>
          row.original.missingProducts.length === 0 ? (
            <span className="text-muted">Being calculated; check again in a minute</span>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {row.original.missingProducts.map((product) => (
                <Tag key={product.id} tone="warning">
                  {product.name}
                </Tag>
              ))}
            </div>
          ),
      },
    ],
    [],
  );

  return (
    <DataTable
      fillHeight
      title="Waiting for a rate"
      subtitle="Installed orders that earn nothing yet until their product rates are configured."
      label="Installed orders waiting for a rate"
      gridId="agent-pay-waiting"
      query={paged.query}
      pages={paged.pages}
      infinite={paged.infinite}
      paginationMode={paged.paginationMode}
      onPaginationModeChange={paged.setPaginationMode}
      scrollResetKey={paged.scrollResetKey}
      segments={segments}
      columns={columns}
      getRowId={(row) => row.id}
      onRowClick={(row) => router.push(`/orders/${row.id}`)}
      empty={<Empty illustration="all-clear" title="Every installed order has earned" />}
    />
  );
}
