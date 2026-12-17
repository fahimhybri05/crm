'use client';

import type { api, ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { LineStatus } from '@/components/line-status';
import { Tag } from '@/components/ui/feedback';
import { formatDate, plural } from '@/lib/format';

export type OrderRow = ResponseOf<typeof api.orders.list>['items'][number];

export const orderColumns: ColumnDef<OrderRow>[] = [
  {
    id: 'customer',
    header: 'Customer',
    cell: ({ row: { original: order } }) => (
      <div className="min-w-40">
        <Link
          href={`/orders/${order.id}`}
          className="font-semibold text-primary underline-offset-2 hover:underline"
        >
          {order.customer.name || 'No name'}
        </Link>
        <div className="text-muted">
          {order.accountNumber ?? order.orderNumber ?? 'No account number'}
        </div>
      </div>
    ),
  },
  {
    id: 'status',
    header: 'Service and commission',
    cell: ({ row: { original: order } }) => (
      <LineStatus service={order.serviceStatus} commission={order.commissionStatus} />
    ),
  },
  {
    id: 'products',
    header: 'Products',
    cell: ({ row }) => (
      <span className="line-clamp-2 min-w-36">
        {row.original.products.map((product) => product.name).join(', ') || '—'}
      </span>
    ),
  },
  {
    id: 'sold',
    header: 'Sold',
    cell: ({ row }) => (
      <span className="whitespace-nowrap">{formatDate(row.original.saleDate)}</span>
    ),
  },
  {
    id: 'install',
    header: 'Install',
    cell: ({ row }) => (
      <span className="whitespace-nowrap">{formatDate(row.original.installDate)}</span>
    ),
  },
  {
    id: 'agent',
    header: 'Agent',
    cell: ({ row: { original: order } }) => (
      <div className="whitespace-nowrap">
        {order.agent.name}
        <div className="text-muted">{order.source.name}</div>
      </div>
    ),
  },
  {
    id: 'exceptions',
    header: 'To check',
    cell: ({ row: { original: order } }) =>
      order.openExceptions > 0 && (
        <Tag tone="warning">{plural(order.openExceptions, 'problem')}</Tag>
      ),
  },
];
