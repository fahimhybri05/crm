'use client';

import { api, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { DataTable, type GridSegmentGroup } from '@/components/data-table';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Tag } from '@/components/ui/feedback';
import { SelectField, TextArea, TextField } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';
import { formatDate, formatMoney, formatNumber } from '@/lib/format';
import { useReferenceOptions } from '@/lib/reference';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';
import { centsOf, MONEY_HINT, MONEY_PATTERN } from './agent-pay-parts';

type Rate = ResponseOf<typeof api.agentPay.rates>['items'][number];
type RateTab = 'all' | 'own' | 'default' | 'rated' | 'missing';

const KEYS = ['agentId'] as const;

export function AgentRatesPage() {
  const { can, today } = useSession();
  const canSet = can('commission.rates');
  const { values, set } = useFilters(KEYS);
  const { agents } = useReferenceOptions();
  const agentId = values.agentId;
  const agentName = agents.find(([id]) => id === agentId)?.[1];
  const card = agentId ? (agentName ?? 'this agent') : 'the default rate card';
  const query = useApi(api.agentPay.rates, { query: agentId ? { agentId } : {} });
  const [tab, setTab] = useState<RateTab>('all');
  const [target, setTarget] = useState<Rate | null>(null);

  const items = useMemo(() => query.data?.items ?? [], [query.data?.items]);
  const activeTab: RateTab = !agentId && (tab === 'own' || tab === 'default') ? 'all' : tab;

  const stats = useMemo(() => {
    let ratedCount = 0;
    let missingCount = 0;
    let ownCount = 0;
    let defaultCount = 0;
    for (const row of items) {
      if (row.currentCents === null) missingCount += 1;
      else ratedCount += 1;
      if (row.ownRate) ownCount += 1;
      else defaultCount += 1;
    }
    return { ratedCount, missingCount, ownCount, defaultCount };
  }, [items]);

  const filteredItems = useMemo(() => {
    switch (activeTab) {
      case 'own':
        return items.filter((row) => row.ownRate);
      case 'default':
        return items.filter((row) => !row.ownRate);
      case 'rated':
        return items.filter((row) => row.currentCents !== null);
      case 'missing':
        return items.filter((row) => row.currentCents === null);
      default:
        return items;
    }
  }, [activeTab, items]);

  const segments = useMemo<GridSegmentGroup>(
    () => ({
      label: 'Rate filter',
      value: activeTab,
      onChange: (value) => setTab(value as RateTab),
      items: [
        { value: 'all', label: `All (${formatNumber(items.length)})` },
        ...(agentId
          ? [
              { value: 'own', label: `Own rate (${formatNumber(stats.ownCount)})` },
              { value: 'default', label: `Default (${formatNumber(stats.defaultCount)})` },
            ]
          : []),
        { value: 'rated', label: `Rated (${formatNumber(stats.ratedCount)})` },
        { value: 'missing', label: `Missing rate (${formatNumber(stats.missingCount)})` },
      ],
    }),
    [
      activeTab,
      agentId,
      items.length,
      stats.defaultCount,
      stats.missingCount,
      stats.ownCount,
      stats.ratedCount,
    ],
  );

  const columns = useMemo<ColumnDef<Rate>[]>(
    () => [
      {
        id: 'product',
        header: 'Product',
        accessorFn: (row) => `${row.product.name} ${row.product.code}`,
        meta: { hideable: false, filterVariant: 'text', minWidth: '12rem' },
        cell: ({ row: { original } }) => (
          <div>
            <span className="font-semibold">{original.product.name}</span>
            {!original.product.active && <span className="ml-2 text-muted">(inactive)</span>}
            <div className="text-xs text-muted">{original.product.code}</div>
          </div>
        ),
      },
      {
        id: 'current',
        header: 'Pays today',
        accessorFn: (row) => row.currentCents ?? -1,
        meta: { numeric: true, filterVariant: 'number' },
        cell: ({ row: { original } }) =>
          original.currentCents === null ? (
            <Tag tone="warning">No rate</Tag>
          ) : (
            <span className="font-semibold tabular-nums">{formatMoney(original.currentCents)}</span>
          ),
      },
      ...(agentId
        ? [
            {
              id: 'source',
              header: 'From',
              accessorFn: (row: Rate) => (row.ownRate ? 'Own rate' : 'Default'),
              meta: {
                filterVariant: 'multiSelect' as const,
                filterOptions: [
                  ['Own rate', 'Own rate'],
                  ['Default', 'Default'],
                ] as const,
              },
              cell: ({ row }: { row: { original: Rate } }) =>
                row.original.ownRate ? <Tag tone="good">Own rate</Tag> : <Tag>Default</Tag>,
            } satisfies ColumnDef<Rate>,
          ]
        : []),
      {
        id: 'history',
        header: 'Changes',
        accessorFn: (row) => row.history.length,
        meta: { minWidth: '14rem' },
        cell: ({ row }) =>
          row.original.history.length === 0 ? (
            <span className="text-muted">None on this card</span>
          ) : (
            <ul className="grid gap-0.5 text-sm">
              {row.original.history.slice(0, 4).map((rate) => (
                <li key={rate.id} className={rate.effectiveFrom > today ? 'text-warning' : ''}>
                  <span className="tabular-nums">{formatMoney(rate.amountCents)}</span> from{' '}
                  {formatDate(rate.effectiveFrom)}
                  {rate.effectiveFrom > today && ' (upcoming)'}
                </li>
              ))}
            </ul>
          ),
      },
      ...(canSet
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">Actions</span>,
              enableSorting: false,
              meta: { hideable: false, pinned: 'right' as const },
              cell: ({ row: { original } }: { row: { original: Rate } }) => (
                <div className="flex justify-end">
                  <Button
                    variant="quiet"
                    className="h-8 px-2.5 text-xs"
                    onClick={() => setTarget(original)}
                  >
                    Set rate
                  </Button>
                </div>
              ),
            } satisfies ColumnDef<Rate>,
          ]
        : []),
    ],
    [agentId, canSet, today],
  );

  return (
    <ViewportPage>
      <div className="grid shrink-0 gap-2">
        <Link
          href="/agent-pay"
          className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-muted transition-colors hover:text-primary"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Agent pay
        </Link>
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid gap-0.5">
            <h1>Agent rates</h1>
            <p className="max-w-prose text-xs text-muted">
              What an agent earns per unit of each product. Products without a custom rate fall back
              to the default card.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {query.data && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Tag tone="good">
                  {formatNumber(stats.ratedCount)}/{formatNumber(items.length)} rated
                </Tag>
                {stats.missingCount > 0 && (
                  <Tag tone="warning">{formatNumber(stats.missingCount)} missing rate</Tag>
                )}
              </div>
            )}
            <SelectField
              compact
              label="Rate card"
              className="w-52 sm:w-60"
              value={agentId ?? ''}
              options={agents}
              empty="Default rate card"
              onChange={(event) => set({ agentId: event.target.value })}
            />
          </div>
        </header>
      </div>

      <Panel flush fillHeight>
        <DataTable
          fillHeight
          title={agentId ? `Rates for ${agentName ?? 'agent'}` : 'Default rate card'}
          subtitle="Rates apply to orders installed on or after the effective date."
          label="Rates by product"
          gridId="agent-rates"
          query={{
            data: query.data && { items: filteredItems },
            error: query.error,
            isPending: query.isPending,
            isPlaceholderData: query.isPlaceholderData,
            isFetching: query.isFetching,
            refetch: query.refetch,
          }}
          segments={segments}
          columns={columns}
          getRowId={(row) => row.product.id}
          empty={
            activeTab === 'all' ? (
              <Empty
                illustration="no-data"
                title="No products yet"
                description="Add products first."
              />
            ) : (
              <Empty
                illustration="no-filter-results"
                title="No products match this view"
                actions={
                  <Button variant="secondary" onClick={() => setTab('all')}>
                    Show all products
                  </Button>
                }
              />
            )
          }
        />
      </Panel>

      {target && (
        <SetRateModal
          agentId={agentId || null}
          card={card}
          rate={target}
          open
          onClose={() => setTarget(null)}
        />
      )}
    </ViewportPage>
  );
}

function SetRateModal({
  agentId,
  card,
  rate,
  open,
  onClose,
}: {
  agentId: string | null;
  card: string;
  rate: Rate;
  open: boolean;
  onClose: () => void;
}) {
  const { today } = useSession();
  const action = useAction(api.agentPay.setRate, [api.agentPay.setRate.tag], () => {
    onClose();
    toast.success('Rate saved');
  });
  const close = () => {
    action.reset();
    onClose();
  };
  const defaultAmount =
    rate.currentCents !== null ? (rate.currentCents / 100).toFixed(2) : undefined;

  return (
    <Dialog title={`What ${card} pays for ${rate.product.name}`} open={open} onClose={close}>
      <form
        key={`${agentId ?? 'default'}-${rate.product.id}`}
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const read = (name: string) => String(form.get(name) ?? '').trim() || undefined;
          action.mutate({
            request: {
              body: {
                agentId,
                productId: rate.product.id,
                amountCents: centsOf(read('amount')),
                effectiveFrom: read('effectiveFrom') ?? today,
                ...(read('reason') && { reason: read('reason') }),
              },
            },
          });
        }}
      >
        <TextField
          label="Amount per unit"
          name="amount"
          defaultValue={defaultAmount}
          inputMode="decimal"
          pattern={MONEY_PATTERN}
          hint={MONEY_HINT}
          required
        />
        <TextField
          label="In force from"
          name="effectiveFrom"
          type="date"
          defaultValue={today}
          hint="Orders installed on or after this date earn this amount. Amounts already earned do not change."
          required
        />
        <TextArea label="Reason" name="reason" maxLength={2000} />
        <ErrorNotice error={action.error} />
        <Button type="submit" variant="primary" pending={action.isPending}>
          Save rate
        </Button>
      </form>
    </Dialog>
  );
}
