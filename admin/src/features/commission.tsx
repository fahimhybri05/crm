'use client';

import { api, orderFilters } from '@crm/contracts';
import { useMemo, useState } from 'react';
import type { z } from 'zod';
import { DataTable } from '@/components/data-table';
import type { FilterChipItem } from '@/components/filter-bar';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty } from '@/components/ui/feedback';
import { SelectField, TextField, type Option } from '@/components/ui/field';
import { usePaginatedApi } from '@/lib/api';
import { useReferenceOptions } from '@/lib/reference';
import { useSession } from '@/lib/session';
import { useDebouncedValue } from '@/lib/use-debounce';
import { useFilters } from '@/lib/use-filters';
import { AgingChart } from './aging-chart';
import { OrderQuickLook } from './order-quick-look';
import { buildOrderColumns, ORDER_PROVINCE_OPTIONS, ORDER_SERVICE_OPTIONS } from './orders-table';

const VIEWS = [
  ['missing', 'Missing', 'No order is missing its commission.'],
  ['disputed', 'Disputed', 'No dispute is open with the provider.'],
  ['expected', 'Expected', 'No commission is on its way.'],
  ['clawed_back', 'Clawed back', 'The provider took nothing back.'],
] as const;

const FILTER_PARAMS = [
  'serviceStatus',
  'agentId',
  'sourceId',
  'productId',
  'province',
  'hasExceptions',
  'saleFrom',
  'saleTo',
  'installFrom',
  'installTo',
] as const;

const ALL_URL_KEYS = ['view', ...FILTER_PARAMS, 'sort', 'limit'] as const;

const SORT_OPTIONS: Option[] = [
  ['saleDate', 'Oldest sold first'],
  ['-saleDate', 'Newest sold first'],
  ['createdAt', 'Oldest added'],
  ['-createdAt', 'Recently added'],
];
const VALID_SORTS = new Set(['saleDate', '-saleDate', 'createdAt', '-createdAt']);
const VALID_LIMITS = new Set([25, 50, 100, 200]);

export function CommissionPage() {
  const { can } = useSession();
  const { values, set } = useFilters(ALL_URL_KEYS);
  const [search, setSearch] = useState('');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const text = useDebouncedValue(search.trim(), 250);
  const [view, , empty] = VIEWS.find(([name]) => name === values.view) ?? VIEWS[0];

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

  const sort = (values.sort && VALID_SORTS.has(values.sort) ? values.sort : 'saleDate') as
    'saleDate' | '-saleDate' | 'createdAt' | '-createdAt';
  const parsedLimit = Number(values.limit);
  const limit = VALID_LIMITS.has(parsedLimit) ? parsedLimit : 50;

  const filterKey = JSON.stringify({ view, ...filters, sort, limit });
  const { agents, sources, products } = useReferenceOptions();
  const paged = usePaginatedApi(
    api.orders.list,
    {
      query: {
        ...filters,
        commissionStatus: view,
        sort,
        limit,
      },
    },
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
        province: {
          value: values.province ?? '',
          onChange: (province) => set({ province }),
        },
        hasExceptions: {
          value: values.hasExceptions ?? '',
          onChange: (hasExceptions) => set({ hasExceptions }),
        },
      }),
    [agents, products, search, set, values],
  );

  const lookupLabel = (options: readonly Option[], id: string | undefined) =>
    (id ? options.find(([value]) => value === id)?.[1] : undefined) ?? id ?? '';

  const chips: FilterChipItem[] = [
    ...(text.length >= 2
      ? [{ key: 'search', label: 'Search', value: text, onClear: () => setSearch('') }]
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

  const isFiltered = chips.length > 0;
  const clearAll = () => {
    setSearch('');
    set(Object.fromEntries(FILTER_PARAMS.map((name) => [name, ''])));
  };

  return (
    <ViewportPage className="h-auto min-h-[calc(100dvh-3.5rem)] md:h-dvh md:overflow-hidden">
      {can('reports.view') && (
        <Panel title="Missing or disputed, by days since install" className="max-w-2xl shrink-0">
          <AgingChart />
        </Panel>
      )}
      <Panel flush fillHeight>
        <DataTable
          title="Commission"
          titleAs="h1"
          subtitle="Orders whose money has not settled, oldest sale first. Open an order to record a payment or a dispute."
          label="Orders by commission status"
          gridId="commission"
          fillHeight
          query={paged.query}
          columns={columns}
          pages={paged.pages}
          infinite={paged.infinite}
          paginationMode={paged.paginationMode}
          onPaginationModeChange={paged.setPaginationMode}
          scrollResetKey={paged.scrollResetKey}
          getRowId={(order) => order.id}
          activeRowId={previewId ?? undefined}
          onRowClick={(order) => setPreviewId(order.id)}
          segments={{
            label: 'Commission status',
            value: view,
            items: VIEWS.map(([value, label]) => ({ value, label })),
            onChange: (next) => set({ view: next }),
          }}
          search={{
            value: search,
            onChange: setSearch,
            label: 'Search by name, account or order number',
            placeholder: 'Name, account, order number',
          }}
          extraFilters={{
            activeCount: chips.filter((c) => c.key !== 'search').length,
            onClear: clearAll,
            render: (close) => (
              <div className="grid gap-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <SelectField
                    label="Agent"
                    empty="Any agent"
                    options={agents}
                    value={values.agentId ?? ''}
                    onChange={(event) => set({ agentId: event.target.value })}
                  />
                  <SelectField
                    label="Lead source"
                    empty="Any source"
                    options={sources}
                    value={values.sourceId ?? ''}
                    onChange={(event) => set({ sourceId: event.target.value })}
                  />
                  <SelectField
                    label="Service"
                    empty="Any service"
                    options={ORDER_SERVICE_OPTIONS}
                    value={values.serviceStatus ?? ''}
                    onChange={(event) => set({ serviceStatus: event.target.value })}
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
                </div>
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
              <Empty illustration="all-clear" title={empty} />
            )
          }
        />
      </Panel>
      <OrderQuickLook orderId={previewId} onClose={() => setPreviewId(null)} />
    </ViewportPage>
  );
}
