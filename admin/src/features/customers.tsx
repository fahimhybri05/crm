'use client';

import { api, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useDeferredValue, useState } from 'react';
import { DataTable } from '@/components/data-table';
import { Page, Panel } from '@/components/page';
import { Empty } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { useApi } from '@/lib/api';
import { usePages } from '@/lib/use-filters';

type Customer = ResponseOf<typeof api.customers.list>['items'][number];

const columns: ColumnDef<Customer>[] = [
  {
    id: 'name',
    header: 'Customer',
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
  { id: 'phone', header: 'Phone', cell: ({ row }) => row.original.phone ?? '—' },
  { id: 'email', header: 'Email', cell: ({ row }) => row.original.email ?? '—' },
  {
    id: 'orders',
    header: 'Orders',
    meta: { numeric: true },
    cell: ({ row }) => row.original.orderCount,
  },
];

/** Ten or more digits without letters, and not shaped like an account number. */
const isPhone = (text: string): boolean =>
  /^[+\d][\d\s().-]{9,}$/.test(text) && !/^\d{3}-\d{4}-\d{4}$/.test(text);

export function CustomersPage() {
  const [search, setSearch] = useState('');
  const text = useDeferredValue(search.trim());
  const filters = isPhone(text) ? { phone: text } : text.length >= 2 ? { search: text } : {};
  const pages = usePages(text);
  const query = useApi(api.customers.list, {
    query: { ...filters, ...(pages.cursor && { cursor: pages.cursor }) },
  });
  return (
    <Page title="Customers">
      <Panel flush>
        <div className="border-b p-4">
          <TextField
            compact
            className="max-w-md"
            type="search"
            label="Search by name, full phone number or account"
            placeholder="Name, full phone number or account"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <DataTable
          label="Customers"
          query={query}
          columns={columns}
          pages={pages}
          empty={
            <Empty title="No customers found">Customers appear when you create an order.</Empty>
          }
        />
      </Panel>
    </Page>
  );
}
