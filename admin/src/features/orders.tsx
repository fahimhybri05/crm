'use client';

import { api, orderFilters, ORDER_SORTS, type OrderSort } from '@crm/contracts';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { z } from 'zod';
import { DataTable, type GridSelection } from '@/components/data-table';
import type { FilterChipItem } from '@/components/filter-bar';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Loading } from '@/components/ui/feedback';
import { SelectField, TextField, type Option } from '@/components/ui/field';
import { useApi, usePaginatedApi } from '@/lib/api';
import { useAssignableOptions, useOrderStatuses, useReferenceOptions } from '@/lib/reference';
import { useSession } from '@/lib/session';
import { useDebouncedValue } from '@/lib/use-debounce';
import { useFilters } from '@/lib/use-filters';
import {
  BulkOrdersDialog,
  ExportOrders,
  ORDER_TYPE_OPTIONS,
  OrderCounts,
  orderTypeLabel,
  SavedViews,
} from './order-board-tools';
import { NoteForm } from './order';
import { TransitionDialog } from './order-dialogs';
import { OrderQuickLook } from './order-quick-look';
import {
  buildOrderColumns,
  type OrderRow,
  ORDER_COMMISSION_OPTIONS,
  ORDER_PROVINCE_OPTIONS,
  ORDER_SERVICE_OPTIONS,
} from './orders-table';

const FILTER_PARAMS = [
  'serviceStatus',
  'statusId',
  'orderType',
  'commissionStatus',
  'agentId',
  'assignedEmployeeId',
  'sourceId',
  'productId',
  'province',
  'hasExceptions',
  'saleFrom',
  'saleTo',
  'installFrom',
  'installTo',
] as const;

const ALL_URL_KEYS = [...FILTER_PARAMS, 'sort', 'limit'] as const;

const SORT_OPTIONS: Option[] = [
  ['-saleDate', 'Newest sold first'],
  ['saleDate', 'Oldest sold first'],
  ['installDate', 'Installs soonest first'],
  ['-installDate', 'Installs latest first'],
  ['-createdAt', 'Recently added'],
  ['createdAt', 'Oldest added'],
];
const VALID_SORTS = new Set<string>(ORDER_SORTS);
const VALID_LIMITS = new Set([25, 50, 100, 200]);

export function OrdersPage() {
  const { can } = useSession();
  const { values, set } = useFilters(ALL_URL_KEYS);
  // A search can hold a customer's name, so it stays out of the address.
  const [search, setSearch] = useState('');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkRows, setBulkRows] = useState<OrderRow[] | null>(null);
  const [rowAction, setRowAction] = useState<{ kind: 'status' | 'note'; order: OrderRow } | null>(
    null,
  );
  const text = useDebouncedValue(search.trim(), 250);

  const rawFilterValues = useMemo(
    () =>
      Object.fromEntries(
        FILTER_PARAMS.flatMap((name) => (values[name] ? [[name, values[name]]] : [])),
      ),
    [values],
  );
  const parsedFilters = orderFilters.safeParse(rawFilterValues);
  const filters = useMemo<z.input<typeof orderFilters>>(
    () => ({
      ...(parsedFilters.success ? (rawFilterValues as z.input<typeof orderFilters>) : {}),
      ...(text.length >= 2 && { search: text }),
    }),
    [parsedFilters.success, rawFilterValues, text],
  );

  const sort = (
    values.sort && VALID_SORTS.has(values.sort) ? values.sort : '-saleDate'
  ) as OrderSort;
  const parsedLimit = Number(values.limit);
  const limit = VALID_LIMITS.has(parsedLimit) ? parsedLimit : 50;

  const filterKey = JSON.stringify({ ...filters, sort, limit });
  const { agents, sources, products } = useReferenceOptions();
  const statuses = useOrderStatuses();
  const assigns = can('orders.assign');
  const people = useAssignableOptions(assigns);
  const paged = usePaginatedApi(
    api.orders.list,
    { query: { ...filters, sort, limit } },
    { filterKey },
  );

  const columns = useMemo(
    () =>
      buildOrderColumns({
        search: { value: search, onChange: setSearch },
        serviceStatus: {
          value: values.serviceStatus ?? '',
          onChange: (serviceStatus) => set({ serviceStatus }),
        },
        commissionStatus: {
          value: values.commissionStatus ?? '',
          onChange: (commissionStatus) => set({ commissionStatus }),
        },
        productId: {
          value: values.productId ?? '',
          options: products,
          onChange: (productId) => set({ productId }),
        },
        saleRange: {
          from: values.saleFrom ?? '',
          to: values.saleTo ?? '',
          onChange: ({ from, to }) => set({ saleFrom: from, saleTo: to }),
        },
        installRange: {
          from: values.installFrom ?? '',
          to: values.installTo ?? '',
          onChange: ({ from, to }) => set({ installFrom: from, installTo: to }),
        },
        agentId: {
          value: values.agentId ?? '',
          options: agents,
          onChange: (agentId) => set({ agentId }),
        },
        ...(assigns && {
          assignedEmployeeId: {
            value: values.assignedEmployeeId ?? '',
            options: people,
            onChange: (assignedEmployeeId: string) => set({ assignedEmployeeId }),
          },
        }),
        orderType: {
          value: values.orderType ?? '',
          onChange: (orderType) => set({ orderType }),
        },
        province: {
          value: values.province ?? '',
          onChange: (province) => set({ province }),
        },
        hasExceptions: {
          value: values.hasExceptions ?? '',
          onChange: (hasExceptions) => set({ hasExceptions }),
        },
        edit: {
          installDate: can('orders.edit'),
          ...(can('orders.transition') && {
            onStatus: (order: OrderRow) => setRowAction({ kind: 'status', order }),
          }),
          onNote: (order: OrderRow) => setRowAction({ kind: 'note', order }),
        },
      }),
    [agents, assigns, can, people, products, search, set, values],
  );

  const lookupLabel = (options: readonly Option[], id: string | undefined) =>
    (id ? options.find(([value]) => value === id)?.[1] : undefined) ?? id ?? '';

  const chips: FilterChipItem[] = [
    ...(text.length >= 2
      ? [{ key: 'search', label: 'Search', value: text, onClear: () => setSearch('') }]
      : []),
    ...(values.serviceStatus
      ? [
          {
            key: 'serviceStatus',
            label: 'Service',
            value: lookupLabel(ORDER_SERVICE_OPTIONS, values.serviceStatus),
            onClear: () => set({ serviceStatus: '' }),
          },
        ]
      : []),
    ...(values.statusId
      ? [
          {
            key: 'statusId',
            label: 'Status',
            value: lookupLabel(statuses.options, values.statusId),
            onClear: () => set({ statusId: '' }),
          },
        ]
      : []),
    ...(values.orderType
      ? [
          {
            key: 'orderType',
            label: 'Type',
            value: orderTypeLabel(values.orderType),
            onClear: () => set({ orderType: '' }),
          },
        ]
      : []),
    ...(values.commissionStatus
      ? [
          {
            key: 'commissionStatus',
            label: 'Commission',
            value: lookupLabel(ORDER_COMMISSION_OPTIONS, values.commissionStatus),
            onClear: () => set({ commissionStatus: '' }),
          },
        ]
      : []),
    ...(values.agentId
      ? [
          {
            key: 'agentId',
            label: 'Agent',
            value: lookupLabel(agents, values.agentId),
            onClear: () => set({ agentId: '' }),
          },
        ]
      : []),
    ...(values.assignedEmployeeId
      ? [
          {
            key: 'assignedEmployeeId',
            label: 'Assigned to',
            value: lookupLabel(people, values.assignedEmployeeId),
            onClear: () => set({ assignedEmployeeId: '' }),
          },
        ]
      : []),
    ...(values.sourceId
      ? [
          {
            key: 'sourceId',
            label: 'Source',
            value: lookupLabel(sources, values.sourceId),
            onClear: () => set({ sourceId: '' }),
          },
        ]
      : []),
    ...(values.productId
      ? [
          {
            key: 'productId',
            label: 'Product',
            value: lookupLabel(products, values.productId),
            onClear: () => set({ productId: '' }),
          },
        ]
      : []),
    ...(values.province
      ? [
          {
            key: 'province',
            label: 'Province',
            value: values.province,
            onClear: () => set({ province: '' }),
          },
        ]
      : []),
    ...(values.hasExceptions
      ? [
          {
            key: 'hasExceptions',
            label: 'Problems',
            value: values.hasExceptions === 'true' ? 'With problems' : 'Without problems',
            onClear: () => set({ hasExceptions: '' }),
          },
        ]
      : []),
    ...(values.saleFrom
      ? [
          {
            key: 'saleFrom',
            label: 'Sold from',
            value: values.saleFrom,
            onClear: () => set({ saleFrom: '' }),
          },
        ]
      : []),
    ...(values.saleTo
      ? [
          {
            key: 'saleTo',
            label: 'Sold to',
            value: values.saleTo,
            onClear: () => set({ saleTo: '' }),
          },
        ]
      : []),
    ...(values.installFrom
      ? [
          {
            key: 'installFrom',
            label: 'Install from',
            value: values.installFrom,
            onClear: () => set({ installFrom: '' }),
          },
        ]
      : []),
    ...(values.installTo
      ? [
          {
            key: 'installTo',
            label: 'Install to',
            value: values.installTo,
            onClear: () => set({ installTo: '' }),
          },
        ]
      : []),
  ];

  const isFiltered = Object.keys(filters).length > 0;
  // Saved views hold what is in the address: the filters and the sort, never the search text.
  const viewQuery = new URLSearchParams(
    ALL_URL_KEYS.flatMap((name) => (values[name] ? [[name, values[name]]] : [])),
  ).toString();
  const applyView = (query: string) => {
    const next = new URLSearchParams(query);
    set(Object.fromEntries(ALL_URL_KEYS.map((name) => [name, next.get(name) ?? ''])));
  };
  const changesMany = can('orders.transition') || can('orders.edit') || can('orders.assign');
  const selection: GridSelection<OrderRow> | undefined = changesMany
    ? {
        selectedIds,
        onChange: setSelectedIds,
        rowLabel: (order) => order.customer.name || 'order without a name',
        renderBulkBar: (rows) => (
          <Button variant="primary" className="h-8 px-3 text-xs" onClick={() => setBulkRows(rows)}>
            Change selected
          </Button>
        ),
      }
    : undefined;
  const clearAll = () => {
    setSearch('');
    set(Object.fromEntries(FILTER_PARAMS.map((name) => [name, ''])));
  };

  return (
    <ViewportPage>
      <Panel flush fillHeight>
        <DataTable
          title="Orders"
          titleAs="h1"
          subtitle={<OrderCounts filters={filters} />}
          label="Orders"
          gridId="orders"
          fillHeight
          query={paged.query}
          columns={columns}
          pages={paged.pages}
          infinite={paged.infinite}
          paginationMode={paged.paginationMode}
          onPaginationModeChange={paged.setPaginationMode}
          scrollResetKey={paged.scrollResetKey}
          getRowId={(order) => order.id}
          selection={selection}
          activeRowId={previewId ?? undefined}
          onRowClick={(order) => setPreviewId(order.id)}
          search={{
            value: search,
            onChange: setSearch,
            label: 'Search by name, account or order number',
            placeholder: 'Name, phone, email, account or order number',
          }}
          toolbarExtra={
            <>
              <SavedViews page="orders" query={viewQuery} onApply={applyView} />
              {can('reports.export') && <ExportOrders filters={filters} />}
              {can('orders.create') && (
                <Button asChild variant="primary" className="h-8 px-2.5 text-xs">
                  <Link href="/orders/new">
                    <Plus aria-hidden />
                    New order
                  </Link>
                </Button>
              )}
            </>
          }
          extraFilters={{
            activeCount: chips.filter((c) => c.key !== 'search').length,
            onClear: clearAll,
            render: (close) => (
              <div className="grid gap-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <SelectField
                    label="Service"
                    empty="Any service"
                    options={ORDER_SERVICE_OPTIONS}
                    value={values.serviceStatus ?? ''}
                    onChange={(event) => set({ serviceStatus: event.target.value })}
                  />
                  <SelectField
                    label="Status"
                    empty="Any status"
                    options={statuses.options}
                    value={values.statusId ?? ''}
                    onChange={(event) => set({ statusId: event.target.value })}
                  />
                  <SelectField
                    label="Order type"
                    empty="Any type"
                    options={ORDER_TYPE_OPTIONS}
                    value={values.orderType ?? ''}
                    onChange={(event) => set({ orderType: event.target.value })}
                  />
                  <SelectField
                    label="Commission"
                    empty="Any commission"
                    options={ORDER_COMMISSION_OPTIONS}
                    value={values.commissionStatus ?? ''}
                    onChange={(event) => set({ commissionStatus: event.target.value })}
                  />
                  <SelectField
                    label="Agent"
                    empty="Any agent"
                    options={agents}
                    value={values.agentId ?? ''}
                    onChange={(event) => set({ agentId: event.target.value })}
                  />
                  {assigns && (
                    <SelectField
                      label="Assigned to"
                      empty="Anyone"
                      options={people}
                      value={values.assignedEmployeeId ?? ''}
                      onChange={(event) => set({ assignedEmployeeId: event.target.value })}
                    />
                  )}
                  <SelectField
                    label="Lead source"
                    empty="Any source"
                    options={sources}
                    value={values.sourceId ?? ''}
                    onChange={(event) => set({ sourceId: event.target.value })}
                  />
                  <SelectField
                    label="Product"
                    empty="Any product"
                    options={products}
                    value={values.productId ?? ''}
                    onChange={(event) => set({ productId: event.target.value })}
                  />
                  <SelectField
                    label="Province"
                    empty="Any province"
                    options={ORDER_PROVINCE_OPTIONS}
                    value={values.province ?? ''}
                    onChange={(event) => set({ province: event.target.value })}
                  />
                </div>
                <SelectField
                  label="Problems"
                  empty="All orders"
                  options={[
                    ['true', 'With problems'],
                    ['false', 'Without problems'],
                  ]}
                  value={values.hasExceptions ?? ''}
                  onChange={(event) => set({ hasExceptions: event.target.value })}
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <TextField
                    label="Sold from"
                    type="date"
                    value={values.saleFrom ?? ''}
                    onChange={(event) => set({ saleFrom: event.target.value })}
                  />
                  <TextField
                    label="Sold to"
                    type="date"
                    value={values.saleTo ?? ''}
                    onChange={(event) => set({ saleTo: event.target.value })}
                  />
                  <TextField
                    label="Install from"
                    type="date"
                    value={values.installFrom ?? ''}
                    onChange={(event) => set({ installFrom: event.target.value })}
                  />
                  <TextField
                    label="Install to"
                    type="date"
                    value={values.installTo ?? ''}
                    onChange={(event) => set({ installTo: event.target.value })}
                  />
                </div>
                <div className="flex justify-end border-t pt-2">
                  <Button variant="primary" className="h-8 px-3 text-xs" onClick={close}>
                    Done
                  </Button>
                </div>
              </div>
            ),
          }}
          activeChips={chips}
          onClearAllFilters={clearAll}
          serverSort={{
            value: sort,
            options: SORT_OPTIONS,
            onChange: (nextSort) => set({ sort: nextSort }),
          }}
          pageSize={{
            value: limit,
            onChange: (nextLimit) => set({ limit: String(nextLimit) }),
          }}
          empty={
            isFiltered ? (
              <Empty
                illustration="no-filter-results"
                title="No orders match these filters"
                description="Remove a filter to see more."
                actions={
                  <Button variant="secondary" onClick={clearAll}>
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <Empty
                illustration="no-data"
                title="No orders yet"
                description="Create the first order, or import a monthly CSV file."
              />
            )
          }
        />
      </Panel>
      <OrderQuickLook orderId={previewId} onClose={() => setPreviewId(null)} />
      {rowAction?.kind === 'status' && (
        <RowStatusDialog orderId={rowAction.order.id} onClose={() => setRowAction(null)} />
      )}
      <Dialog
        title={`Add a note for ${rowAction?.order.customer.name || 'this order'}`}
        open={rowAction?.kind === 'note'}
        onClose={() => setRowAction(null)}
      >
        {rowAction?.kind === 'note' && (
          <NoteForm
            orderId={rowAction.order.id}
            label="Note"
            submit="Add note"
            onDone={() => setRowAction(null)}
            onCancel={() => setRowAction(null)}
          />
        )}
      </Dialog>
      <BulkOrdersDialog
        orders={bulkRows ?? []}
        open={bulkRows !== null}
        onClose={() => setBulkRows(null)}
        onDone={() => {
          setBulkRows(null);
          setSelectedIds(new Set());
        }}
      />
    </ViewportPage>
  );
}

/** Reads the order's allowed next statuses, then offers the same status change as its page. */
function RowStatusDialog({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { data, error, isPending, refetch } = useApi(api.orders.get, { params: { id: orderId } });
  if (data) return <TransitionDialog order={data} open onClose={onClose} />;
  return (
    <Dialog title="Change status" open onClose={onClose}>
      {isPending && <Loading />}
      <ErrorNotice error={error} onRetry={() => void refetch()} />
    </Dialog>
  );
}
