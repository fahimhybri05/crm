'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { COMMISSION_STATUSES, PROVINCES, SERVICE_STATUSES } from '@crm/domain';
import type { ColumnDef } from '@tanstack/react-table';
import { MessageSquarePlus, Pencil } from 'lucide-react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import type { ServerHeaderFilter } from '@/components/data-table';
import { COMMISSION_LABELS, LineStatus, serviceLabel } from '@/components/line-status';
import { Tag } from '@/components/ui/feedback';
import { SelectField, type Option } from '@/components/ui/field';
import { ApiProblem, useAction } from '@/lib/api';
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
  /** Inline changes, offered only to users the API would allow them to. */
  edit?: {
    /** Install date changes in the cell (orders.edit). */
    installDate: boolean;
    /** Opens the status change for a row (orders.transition). */
    onStatus?: (order: OrderRow) => void;
    /** Opens a quick note for a row. */
    onNote?: (order: OrderRow) => void;
  };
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
          <div className="flex items-center gap-1 text-muted">
            {order.accountNumber ?? order.orderNumber ?? 'No account number'}
            {hooks?.edit?.onNote && (
              <button
                type="button"
                className="rounded p-0.5 text-muted hover:bg-primary/10 hover:text-primary"
                aria-label={`Add a note to the order of ${order.customer.name || 'this customer'}`}
                title="Add a note"
                onClick={() => hooks.edit?.onNote?.(order)}
              >
                <MessageSquarePlus className="size-3.5" aria-hidden />
              </button>
            )}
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
      cell: ({ row: { original: order } }) => {
        const status = (
          <LineStatus
            service={order.serviceStatus}
            commission={order.commissionStatus}
            label={order.status.name}
          />
        );
        const onStatus = hooks?.edit?.onStatus;
        return onStatus ? (
          <button
            type="button"
            className="rounded text-left hover:bg-primary/10"
            aria-label={`Change the status of ${order.customer.name || 'this order'}, now ${order.status.name}`}
            onClick={() => onStatus(order)}
          >
            {status}
          </button>
        ) : (
          status
        );
      },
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
      cell: ({ row }) =>
        hooks?.edit?.installDate ? (
          <InstallDateCell order={row.original} />
        ) : (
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

/**
 * The install date, changed in place: the click opens a date field, Enter or leaving the field
 * saves, Escape cancels. The save sends the row's version, so a change made meanwhile by someone
 * else is refused and the list is read again.
 */
function InstallDateCell({ order }: { order: OrderRow }) {
  const queries = useQueryClient();
  const [editing, setEditing] = useState(false);
  // Enter saves and the field then loses focus; this keeps that from saving twice.
  const sending = useRef(false);
  // Escape removes the field, and the browser may then report it as left: that must not save.
  const cancelled = useRef(false);
  const save = useAction(api.orders.update, ['orders'], () => {
    setEditing(false);
    toast.success('Install date saved');
  });
  const commit = (value: string) => {
    if (sending.current || cancelled.current) return;
    const next = value || null;
    if (next === order.installDate) return setEditing(false);
    sending.current = true;
    save.mutate(
      {
        request: { params: { id: order.id }, body: { installDate: next } },
        version: order.version,
      },
      {
        onSettled: () => {
          sending.current = false;
        },
        onError: (error) => {
          const conflict = error instanceof ApiProblem && error.problem.code === 'version_conflict';
          toast.error(
            conflict ? 'Someone else changed this order. The list was read again.' : error.message,
          );
          if (conflict) {
            setEditing(false);
            void queries.invalidateQueries({ queryKey: ['orders'] });
          }
        },
      },
    );
  };
  if (!editing) {
    return (
      <button
        type="button"
        className="group inline-flex items-center gap-1 whitespace-nowrap rounded px-1 -mx-1 hover:bg-primary/10"
        aria-label={`Change the install date of ${order.customer.name || 'this order'}, now ${order.installDate ? formatDate(order.installDate) : 'not set'}`}
        onClick={() => {
          cancelled.current = false;
          setEditing(true);
        }}
      >
        {formatDate(order.installDate)}
        <Pencil className="size-3 opacity-0 group-hover:opacity-60" aria-hidden />
      </button>
    );
  }
  return (
    <input
      type="date"
      autoFocus
      aria-label="Install date"
      className="w-36 rounded border bg-surface px-1 py-0.5 text-sm"
      defaultValue={order.installDate ?? ''}
      min={order.saleDate}
      disabled={save.isPending}
      onBlur={(event) => commit(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit(event.currentTarget.value);
        if (event.key === 'Escape') {
          cancelled.current = true;
          setEditing(false);
        }
      }}
    />
  );
}
