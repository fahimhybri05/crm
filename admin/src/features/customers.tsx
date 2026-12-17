'use client';

import { api, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { DataTable } from '@/components/data-table';
import type { FilterChipItem } from '@/components/filter-bar';
import { Panel, ViewportPage } from '@/components/page';
import { Empty, Tag } from '@/components/ui/feedback';
import { usePaginatedApi } from '@/lib/api';
import { formatNumber } from '@/lib/format';
import { useDebouncedValue } from '@/lib/use-debounce';
import { useFilters } from '@/lib/use-filters';

type Customer = ResponseOf<typeof api.customers.list>['items'][number];

/** Ten or more digits without letters, and not shaped like an account number. */
const isPhone = (text: string): boolean =>
  /^[+\d][\d\s().-]{9,}$/.test(text) && !/^\d{3}-\d{4}-\d{4}$/.test(text);

const URL_KEYS = ['limit'] as const;
const VALID_LIMITS = new Set([25, 50, 100, 200]);

export function CustomersPage() {
  const router = useRouter();
  const { values, set } = useFilters(URL_KEYS);
  const [search, setSearch] = useState('');
  const text = useDebouncedValue(search.trim(), 250);
  const phoneMode = isPhone(text);
  const filters = phoneMode ? { phone: text } : text.length >= 2 ? { search: text } : {};
  const parsedLimit = Number(values.limit);
  const limit = VALID_LIMITS.has(parsedLimit) ? parsedLimit : 50;

  const filterKey = JSON.stringify({ ...filters, limit });
  const paged = usePaginatedApi(
    api.customers.list,
    { query: { ...filters, limit } },
    { filterKey },
  );

  const columns = useMemo<ColumnDef<Customer>[]>(
    () => [
      {
        id: 'name',
        header: 'Customer',
        accessorKey: 'name',
        meta: {
          hideable: false,
          headerFilter: {
            type: 'text',
            value: search,
            onChange: setSearch,
            placeholder: 'Name, full phone, account',
          },
        },
        cell: ({ row: { original: customer } }) => (
          <div>
            <Link
              href={`/customers/${customer.id}`}
              className="font-semibold text-primary hover:underline"
            >
              {customer.name || 'No name'}
            </Link>
            {customer.type === 'business' && <div className="text-muted">Business</div>}
          </div>
        ),
      },
      {
        id: 'type',
        header: 'Type',
        accessorKey: 'type',
        meta: {
          filterVariant: 'multiSelect',
          filterOptions: [
            ['person', 'Person'],
            ['business', 'Business'],
          ],
        },
        cell: ({ row }) => (row.original.type === 'business' ? 'Business' : 'Person'),
      },
      {
        id: 'phone',
        header: 'Phone',
        accessorFn: (customer) => customer.phone ?? '',
        cell: ({ row }) => row.original.phone ?? '—',
      },
      {
        id: 'email',
        header: 'Email',
        accessorFn: (customer) => customer.email ?? '',
        cell: ({ row }) => row.original.email ?? '—',
      },
      {
        id: 'orders',
        header: 'Orders',
        accessorKey: 'orderCount',
        meta: { numeric: true, filterVariant: 'number' },
        cell: ({ row }) => formatNumber(row.original.orderCount),
      },
    ],
    [search],
  );

  const chips: FilterChipItem[] = text
    ? [
        {
          key: 'search',
          label: phoneMode ? 'Phone' : 'Search',
          value: text,
          onClear: () => setSearch(''),
        },
      ]
    : [];

  return (
    <ViewportPage>
      <Panel flush fillHeight>
        <DataTable
          title="Customers"
          titleAs="h1"
          subtitle="Contact details stay masked in lists for privacy."
          label="Customers"
          gridId="customers"
          fillHeight
          query={paged.query}
          columns={columns}
          pages={paged.pages}
          infinite={paged.infinite}
          paginationMode={paged.paginationMode}
          onPaginationModeChange={paged.setPaginationMode}
          scrollResetKey={paged.scrollResetKey}
          onRowClick={(customer) => router.push(`/customers/${customer.id}`)}
          search={{
            value: search,
            onChange: setSearch,
            label: 'Search by name, full phone number or account',
            placeholder: 'Name, full phone number or account',
            badge:
              text.length >= 2 ? (
                <Tag tone={phoneMode ? 'good' : 'neutral'}>
                  {phoneMode ? 'Exact phone match' : 'Name / account match'}
                </Tag>
              ) : undefined,
          }}
          activeChips={chips}
          onClearAllFilters={() => setSearch('')}
          pageSize={{
            value: limit,
            onChange: (nextLimit) => set({ limit: String(nextLimit) }),
          }}
          empty={
            <Empty title="No customers found">Customers appear when you create an order.</Empty>
          }
        />
      </Panel>
    </ViewportPage>
  );
}
