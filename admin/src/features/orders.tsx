'use client';

import { api, orderFilters, toHttpRequest } from '@crm/contracts';
import { COMMISSION_STATUSES, SERVICE_STATUSES } from '@crm/domain';
import { Download, Plus } from 'lucide-react';
import Link from 'next/link';
import { useDeferredValue, useState } from 'react';
import { DataTable } from '@/components/data-table';
import { COMMISSION_LABELS, serviceLabel } from '@/components/line-status';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty } from '@/components/ui/feedback';
import { SelectField, TextField, type Option } from '@/components/ui/field';
import { useApi } from '@/lib/api';
import { useReferenceOptions } from '@/lib/reference';
import { useSession } from '@/lib/session';
import { useFilters, usePages } from '@/lib/use-filters';
import { orderColumns } from './orders-table';

const FILTERS = [
  'serviceStatus',
  'commissionStatus',
  'agentId',
  'sourceId',
  'productId',
  'saleFrom',
  'saleTo',
  'hasExceptions',
] as const;

const SERVICE_OPTIONS: Option[] = SERVICE_STATUSES.map((s) => [s, serviceLabel(s)]);
const COMMISSION_OPTIONS: Option[] = COMMISSION_STATUSES.map((s) => [s, COMMISSION_LABELS[s]]);

export function OrdersPage() {
  const { can } = useSession();
  const { values, set } = useFilters(FILTERS);
  // A search can hold a customer's name, so it stays out of the address.
  const [search, setSearch] = useState('');
  const text = useDeferredValue(search.trim());
  // An address edited by hand can hold anything; an invalid filter set is ignored.
  const isValid = orderFilters.safeParse(values).success;
  const filters = {
    ...(isValid && (values as object)),
    ...(text.length >= 2 && { search: text }),
  };
  const pages = usePages(JSON.stringify(filters));
  const { agents, sources, products } = useReferenceOptions();
  const query = useApi(api.orders.list, {
    query: { ...filters, limit: 50, ...(pages.cursor && { cursor: pages.cursor }) },
  });
  const isFiltered = Object.keys(filters).length > 0;
  const select = (name: (typeof FILTERS)[number], label: string, options: Option[]) => (
    <SelectField
      compact
      className="lg:w-44"
      label={label}
      empty={label}
      options={options}
      value={values[name] ?? ''}
      onChange={(event) => set({ [name]: event.target.value })}
    />
  );

  return (
    <Page
      title="Orders"
      actions={
        <>
          {can('reports.export') && (
            <Button asChild>
              <a href={`/api/v1${toHttpRequest(api.reports.exportOrders, { query: filters }).url}`}>
                <Download aria-hidden />
                Download CSV
              </a>
            </Button>
          )}
          {can('orders.create') && (
            <Button asChild variant="primary">
              <Link href="/orders/new">
                <Plus aria-hidden />
                New order
              </Link>
            </Button>
          )}
        </>
      }
    >
      <Panel flush>
        <div className="grid grid-cols-2 gap-2 border-b p-4 lg:flex lg:flex-wrap">
          <TextField
            compact
            className="col-span-2 lg:w-64"
            type="search"
            label="Search by name, account or order number"
            placeholder="Name, account, order number"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {select('serviceStatus', 'Any service', SERVICE_OPTIONS)}
          {select('commissionStatus', 'Any commission', COMMISSION_OPTIONS)}
          {select('agentId', 'Any agent', agents)}
          {select('sourceId', 'Any source', sources)}
          {select('productId', 'Any product', products)}
          {select('hasExceptions', 'All orders', [
            ['true', 'With problems'],
            ['false', 'Without problems'],
          ])}
          <DateFilter
            label="Sold from"
            value={values.saleFrom}
            onChange={(saleFrom) => set({ saleFrom })}
          />
          <DateFilter
            label="Sold to"
            value={values.saleTo}
            onChange={(saleTo) => set({ saleTo })}
          />
          <Button
            variant="quiet"
            disabled={!isFiltered}
            onClick={() => {
              setSearch('');
              set(Object.fromEntries(FILTERS.map((name) => [name, ''])));
            }}
          >
            Clear filters
          </Button>
        </div>
        <DataTable
          label="Orders"
          query={query}
          columns={orderColumns}
          pages={pages}
          empty={
            isFiltered ? (
              <Empty title="No orders match these filters">Remove a filter to see more.</Empty>
            ) : (
              <Empty title="No orders yet">
                Create the first order, or import a monthly CSV file.
              </Empty>
            )
          }
        />
      </Panel>
    </Page>
  );
}

function DateFilter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <div className="col-span-2 flex items-center gap-2">
      <span className="w-16 shrink-0 lg:w-auto text-sm text-muted" aria-hidden>
        {label}
      </span>
      <TextField
        compact
        className="min-w-0 flex-1"
        type="date"
        label={label}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
