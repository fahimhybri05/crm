'use client';

import type { api, ResponseOf } from '@crm/contracts';
import { COMMISSION_STATUSES, PROVINCES, SERVICE_STATUSES } from '@crm/domain';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import type { ServerHeaderFilter } from '@/components/data-table';
import { COMMISSION_LABELS, LineStatus, serviceLabel } from '@/components/line-status';
import { Tag } from '@/components/ui/feedback';
import { SelectField, type Option } from '@/components/ui/field';
import { formatDate, plural } from '@/lib/format';
import { ORDER_TYPE_OPTIONS, orderTypeLabel } from './order-board-tools';

export type OrderRow = ResponseOf<typeof api.orders.list>['items'][number];

export const ORDER_SERVICE_OPTIONS: Option[] = SERVICE_STATUSES.map((s) => [s, serviceLabel(s)]);
export const ORDER_COMMISSION_OPTIONS: Option[] = COMMISSION_STATUSES.map((s) => [
  s,
  COMMISSION_LABELS[s],
]);
export const ORDER_PROVINCE_OPTIONS: Option[] = PROVINCES.map((p) => [p, p]);
const EXCEPTION_OPTIONS: Option[] = [
  ['true', 'With problems'],
  ['false', 'Without problems'],
];

export interface OrderColumnFilterHooks {
  search?: { value: string; onChange: (value: string) => void };
  serviceStatus?: { value: string; onChange: (value: string) => void };
  commissionStatus?: { value: string; onChange: (value: string) => void };
  productId?: { value: string; options: readonly Option[]; onChange: (value: string) => void };
  saleRange?: {
    from: string;
    to: string;
    onChange: (range: { from: string; to: string }) => void;
  };
  installRange?: {
    from: string;
    to: string;
    onChange: (range: { from: string; to: string }) => void;
  };
  agentId?: { value: string; options: readonly Option[]; onChange: (value: string) => void };
  /** Present only for users who assign orders; adds the "Assigned to" column. */
  assignedEmployeeId?: {
    value: string;
    options: readonly Option[];
    onChange: (value: string) => void;
  };
  orderType?: { value: string; onChange: (value: string) => void };
  province?: { value: string; onChange: (value: string) => void };
  hasExceptions?: { value: string; onChange: (value: string) => void };
}

export function buildOrderColumns(hooks?: OrderColumnFilterHooks): ColumnDef<OrderRow>[] {
  const statusHeaderFilter: ServerHeaderFilter | undefined =
    hooks?.serviceStatus || hooks?.commissionStatus
      ? {
          type: 'custom',
          active: Boolean(hooks.serviceStatus?.value || hooks.commissionStatus?.value),
          onClear: () => {
            hooks.serviceStatus?.onChange('');
            hooks.commissionStatus?.onChange('');
          },
          render: () => (
            <div className="grid gap-2">
              {hooks.serviceStatus && (
                <SelectField
                  label="Service status"
                  empty="Any service"
                  options={ORDER_SERVICE_OPTIONS}
                  value={hooks.serviceStatus.value}
                  onChange={(event) => hooks.serviceStatus?.onChange(event.target.value)}
                />
              )}
              {hooks.commissionStatus && (
                <SelectField
                  label="Commission status"
                  empty="Any commission"
                  options={ORDER_COMMISSION_OPTIONS}
                  value={hooks.commissionStatus.value}
                  onChange={(event) => hooks.commissionStatus?.onChange(event.target.value)}
                />
              )}
            </div>
          ),
        }
      : undefined;

  return [
    {
      id: 'customer',
      header: 'Customer',
      accessorFn: (order) =>
        `${order.customer.name} ${order.accountNumber ?? ''} ${order.orderNumber ?? ''}`.trim(),
      meta: {
        hideable: false,
        ...(hooks?.search
          ? {
              headerFilter: {
                type: 'text',
                value: hooks.search.value,
                onChange: hooks.search.onChange,
                placeholder: 'Name, account, order #',
              },
            }
          : { filterVariant: 'text' }),
      },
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
      accessorFn: (order) => `${order.status.name} / ${COMMISSION_LABELS[order.commissionStatus]}`,
      meta: statusHeaderFilter
        ? { headerFilter: statusHeaderFilter }
        : { filterVariant: 'multiSelect' },
      cell: ({ row: { original: order } }) => (
        <LineStatus
          service={order.serviceStatus}
          commission={order.commissionStatus}
          label={order.status.name}
        />
      ),
    },
    {
      id: 'products',
      header: 'Products',
      accessorFn: (order) => order.products.map((product) => product.name).join(', '),
      meta: hooks?.productId
        ? {
            headerFilter: {
              type: 'singleSelect',
              value: hooks.productId.value,
              options: hooks.productId.options,
              onChange: hooks.productId.onChange,
            },
          }
        : { filterVariant: 'text' },
      cell: ({ row }) => (
        <span className="line-clamp-2 min-w-36">
          {row.original.products.map((product) => product.name).join(', ') || '—'}
        </span>
      ),
    },
    {
      id: 'sold',
      header: 'Sold',
      accessorFn: (order) => order.saleDate,
      meta: hooks?.saleRange
        ? {
            headerFilter: {
              type: 'dateRange',
              from: hooks.saleRange.from,
              to: hooks.saleRange.to,
              onChange: hooks.saleRange.onChange,
            },
          }
        : { filterVariant: 'dateRange' },
      cell: ({ row }) => (
        <span className="whitespace-nowrap">{formatDate(row.original.saleDate)}</span>
      ),
    },
    {
      id: 'install',
      header: 'Install',
      accessorFn: (order) => order.installDate ?? '',
      meta: hooks?.installRange
        ? {
            headerFilter: {
              type: 'dateRange',
              from: hooks.installRange.from,
              to: hooks.installRange.to,
              onChange: hooks.installRange.onChange,
            },
          }
        : { filterVariant: 'dateRange' },
      cell: ({ row }) => (
        <span className="whitespace-nowrap">{formatDate(row.original.installDate)}</span>
      ),
    },
    {
      id: 'agent',
      header: 'Agent',
      accessorFn: (order) => order.agent.name,
      meta: hooks?.agentId
        ? {
            headerFilter: {
              type: 'singleSelect',
              value: hooks.agentId.value,
              options: hooks.agentId.options,
              onChange: hooks.agentId.onChange,
            },
          }
        : { filterVariant: 'multiSelect' },
      cell: ({ row: { original: order } }) => (
        <div className="whitespace-nowrap">
          {order.agent.name}
          <div className="text-muted">{order.source.name}</div>
        </div>
      ),
    },
    ...(hooks?.assignedEmployeeId ? [assignedColumn(hooks.assignedEmployeeId)] : []),
    {
      id: 'orderType',
      header: 'Type',
      accessorFn: (order) => orderTypeLabel(order.orderType),
      meta: hooks?.orderType
        ? {
            headerFilter: {
              type: 'singleSelect',
              value: hooks.orderType.value,
              options: ORDER_TYPE_OPTIONS,
              onChange: hooks.orderType.onChange,
            },
          }
        : { filterVariant: 'multiSelect' },
      cell: ({ row }) => (
        <span className="whitespace-nowrap">{orderTypeLabel(row.original.orderType)}</span>
      ),
    },
    {
      id: 'province',
      header: 'Province',
      accessorFn: (order) => order.province ?? '',
      meta: hooks?.province
        ? {
            headerFilter: {
              type: 'singleSelect',
              value: hooks.province.value,
              options: ORDER_PROVINCE_OPTIONS,
              onChange: hooks.province.onChange,
            },
          }
        : { filterVariant: 'multiSelect' },
      cell: ({ row }) => row.original.province ?? '—',
    },
    {
      id: 'exceptions',
      header: 'To check',
      accessorFn: (order) => order.openExceptions,
      meta: {
        numeric: true,
        ...(hooks?.hasExceptions
          ? {
              headerFilter: {
                type: 'singleSelect',
                value: hooks.hasExceptions.value,
                options: EXCEPTION_OPTIONS,
                onChange: hooks.hasExceptions.onChange,
              },
            }
          : { filterVariant: 'number' }),
      },
      cell: ({ row: { original: order } }) =>
        order.openExceptions > 0 && (
          <Tag tone="warning">{plural(order.openExceptions, 'problem')}</Tag>
        ),
    },
  ];
}

export const orderColumns: ColumnDef<OrderRow>[] = buildOrderColumns();

function assignedColumn(
  filter: NonNullable<OrderColumnFilterHooks['assignedEmployeeId']>,
): ColumnDef<OrderRow> {
  return {
    id: 'assignedEmployee',
    header: 'Assigned to',
    accessorFn: (order) => order.assignedEmployee?.name ?? '',
    meta: {
      headerFilter: {
        type: 'singleSelect',
        value: filter.value,
        options: filter.options,
        onChange: filter.onChange,
      },
    },
    cell: ({ row }) => (
      <span className="whitespace-nowrap">{row.original.assignedEmployee?.name ?? '—'}</span>
    ),
  };
}
