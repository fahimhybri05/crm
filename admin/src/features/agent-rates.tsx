'use client';

import { api, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';
import { DataTable } from '@/components/data-table';
import { Page, Panel } from '@/components/page';
import { Empty, Tag } from '@/components/ui/feedback';
import { SelectField, TextArea, TextField } from '@/components/ui/field';
import { useApi } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';
import { useReferenceOptions } from '@/lib/reference';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';
import { centsOf, MONEY_HINT, MONEY_PATTERN } from './agent-pay-parts';
import { RecordDialog } from './record-dialog';

type Rate = ResponseOf<typeof api.agentPay.rates>['items'][number];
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

  const columns = useMemo<ColumnDef<Rate>[]>(
    () => [
      {
        id: 'product',
        header: 'Product',
        accessorFn: (row) => `${row.product.name} ${row.product.code}`,
        meta: { hideable: false, filterVariant: 'text' },
        cell: ({ row: { original } }) => (
          <div>
            <span className="font-semibold">{original.product.name}</span>
            {!original.product.active && <span className="ml-2 text-muted">(inactive)</span>}
            <div className="text-muted">{original.product.code}</div>
          </div>
        ),
      },
      {
        id: 'current',
        header: 'Pays today',
        accessorFn: (row) => row.currentCents ?? -1,
        meta: { numeric: true },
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
                  <RecordDialog
                    endpoint={api.agentPay.setRate}
                    button="Set rate"
                    title={`What ${card} pays for ${original.product.name}`}
                    done="Rate saved"
                    save="Save rate"
                    toRequest={(read) => ({
                      body: {
                        agentId: agentId ?? null,
                        productId: original.product.id,
                        amountCents: centsOf(read('amount')),
                        effectiveFrom: read('effectiveFrom') ?? today,
                        ...(read('reason') && { reason: read('reason') }),
                      },
                    })}
                  >
                    <TextField
                      label="Amount per unit"
                      name="amount"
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
                  </RecordDialog>
                </div>
              ),
            } satisfies ColumnDef<Rate>,
          ]
        : []),
    ],
    [agentId, canSet, card, today],
  );

  return (
    <Page
      title="Agent rates"
      about="What an agent earns for one unit of each product. An agent without a rate of their own for a product earns the default rate."
      back={{ href: '/agent-pay', label: 'Agent pay' }}
    >
      <SelectField
        label="Rate card"
        className="max-w-sm"
        value={agentId ?? ''}
        options={agents}
        empty="Default rate card"
        onChange={(event) => set({ agentId: event.target.value })}
      />
      <Panel flush>
        <DataTable
          title={agentId ? `Rates for ${agentName ?? 'agent'}` : 'Default rate card'}
          label="Rates by product"
          gridId="agent-rates"
          query={query}
          columns={columns}
          getRowId={(row) => row.product.id}
          empty={<Empty title="No products yet">Add products first.</Empty>}
        />
      </Panel>
    </Page>
  );
}
