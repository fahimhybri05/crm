'use client';

import { api, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { useMemo } from 'react';
import { z } from 'zod';
import { DataTable } from '@/components/data-table';
import { DateRangePresets, type FilterChipItem } from '@/components/filter-bar';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty } from '@/components/ui/feedback';
import { SelectField, TextField, type Option } from '@/components/ui/field';
import { useApi, usePaginatedApi } from '@/lib/api';
import { formatMoney, formatTime, humanize } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';

type Entry = ResponseOf<typeof api.audit.list>['items'][number];

const FILTERS = ['entity', 'entityId', 'actorId', 'from', 'to', 'limit'] as const;
const ENTITIES: readonly Option[] = [
  ['order', 'Orders'],
  ['customer', 'Customers'],
  ['exception', 'Exceptions'],
  ['import', 'Imports'],
  ['user', 'Users and sign-in'],
  ['policy', 'Business rules'],
  ['agent', 'Agents'],
  ['lead_source', 'Lead sources'],
  ['product', 'Products'],
  ['report', 'Downloads'],
];
const VALID_LIMITS = new Set([25, 50, 100, 200]);
const uuidSchema = z.uuid();

const show = (value: unknown): string => {
  if (value === null || value === undefined) return 'empty';
  if (Array.isArray(value)) return value.map(show).join(', ');
  return typeof value === 'string' ? value : JSON.stringify(value);
};

function Details({ diff }: { diff: unknown }) {
  if (typeof diff !== 'object' || diff === null) return null;
  return Object.entries(diff).map(([name, value]: [string, unknown]) => {
    if (name.endsWith('Cents') && typeof value === 'number') {
      return <div key={name}>{`${humanize(name.slice(0, -5))}: ${formatMoney(value)}`}</div>;
    }
    const isChange =
      typeof value === 'object' && value !== null && 'from' in value && 'to' in value;
    return (
      <div key={name}>
        {humanize(name)}: {isChange ? `${show(value.from)} to ${show(value.to)}` : show(value)}
      </div>
    );
  });
}

export function AuditPage() {
  const { can } = useSession();
  const { values, set } = useFilters(FILTERS);
  const from = z.iso.date().safeParse(values.from).success ? values.from : undefined;
  const to = z.iso.date().safeParse(values.to).success ? values.to : undefined;
  const actorId = uuidSchema.safeParse(values.actorId).success ? values.actorId : undefined;
  const entityId = values.entityId?.trim() || undefined;
  const parsedLimit = Number(values.limit);
  const limit = VALID_LIMITS.has(parsedLimit) ? parsedLimit : 50;

  const filterKey = JSON.stringify({
    entity: values.entity,
    entityId,
    actorId,
    from,
    to,
    limit,
  });
  const usersQuery = useApi(
    api.users.list,
    { query: { limit: 200 } },
    { enabled: can('users.manage'), staleTime: 5 * 60_000 },
  );
  const paged = usePaginatedApi(
    api.audit.list,
    {
      query: {
        limit,
        ...(values.entity && { entity: values.entity }),
        ...(entityId && { entityId }),
        ...(actorId && { actorId }),
        ...(from && { from }),
        ...(to && { to }),
      },
    },
    { filterKey },
  );

  const userOptions = useMemo<Option[]>(
    () => (usersQuery.data?.items ?? []).map((member) => [member.id, member.displayName] as const),
    [usersQuery.data],
  );

  const columns = useMemo<ColumnDef<Entry>[]>(
    () => [
      {
        id: 'at',
        header: 'When',
        accessorKey: 'at',
        meta: {
          headerFilter: {
            type: 'dateRange',
            from: from ?? '',
            to: to ?? '',
            onChange: ({ from: nextFrom, to: nextTo }) => set({ from: nextFrom, to: nextTo }),
          },
        },
        cell: ({ row }) => <span className="whitespace-nowrap">{formatTime(row.original.at)}</span>,
      },
      {
        id: 'actor',
        header: 'Who',
        accessorFn: (entry) => `${entry.actor} ${entry.ip ?? ''}`.trim(),
        meta: {
          headerFilter: can('users.manage')
            ? {
                type: 'singleSelect',
                value: actorId ?? '',
                options: userOptions,
                onChange: (next) => set({ actorId: next }),
              }
            : {
                type: 'text',
                value: values.actorId ?? '',
                onChange: (next) => set({ actorId: next.trim() }),
                placeholder: 'User UUID…',
              },
        },
        cell: ({ row: { original: entry } }) => (
          <div>
            {entry.actor}
            {entry.ip && <div className="text-muted">{entry.ip}</div>}
          </div>
        ),
      },
      {
        id: 'action',
        header: 'What',
        accessorFn: (entry) => humanize(entry.action),
        meta: { filterVariant: 'multiSelect' },
        cell: ({ row }) => humanize(row.original.action),
      },
      {
        id: 'entity',
        header: 'Record type',
        accessorFn: (entry) => humanize(entry.entity),
        meta: {
          headerFilter: {
            type: 'singleSelect',
            value: values.entity ?? '',
            options: ENTITIES,
            onChange: (entity) => set({ entity }),
          },
        },
        cell: ({ row }) => humanize(row.original.entity),
      },
      {
        id: 'diff',
        header: 'Details',
        accessorFn: (entry) => `${entry.entityId} ${JSON.stringify(entry.diff ?? '')}`,
        meta: {
          headerFilter: {
            type: 'text',
            value: values.entityId ?? '',
            onChange: (next) => set({ entityId: next.trim() }),
            placeholder: 'Exact record ID…',
          },
        },
        cell: ({ row: { original: entry } }) => (
          <div className="max-w-xl min-w-60 break-words">
            <Details diff={entry.diff} />
            <div className="text-sm text-muted">{entry.entityId}</div>
          </div>
        ),
      },
    ],
    [actorId, can, from, set, to, userOptions, values.actorId, values.entity, values.entityId],
  );

  const chips: FilterChipItem[] = [
    ...(values.entity
      ? [
          {
            key: 'entity',
            label: 'About',
            value: ENTITIES.find(([code]) => code === values.entity)?.[1] ?? values.entity,
            onClear: () => set({ entity: '' }),
          },
        ]
      : []),
    ...(from
      ? [{ key: 'from', label: 'From', value: from, onClear: () => set({ from: '' }) }]
      : []),
    ...(to ? [{ key: 'to', label: 'To', value: to, onClear: () => set({ to: '' }) }] : []),
    ...(actorId
      ? [
          {
            key: 'actorId',
            label: 'Actor',
            value: userOptions.find(([id]) => id === actorId)?.[1] ?? actorId,
            onClear: () => set({ actorId: '' }),
          },
        ]
      : []),
    ...(entityId
      ? [
          {
            key: 'entityId',
            label: 'Record ID',
            value: entityId,
            onClear: () => set({ entityId: '' }),
          },
        ]
      : []),
  ];

  const clearAll = () => set({ entity: '', entityId: '', actorId: '', from: '', to: '' });

  return (
    <ViewportPage>
      <Panel flush fillHeight>
        <DataTable
          title="Audit log"
          titleAs="h1"
          subtitle="Every change, who made it and when. It cannot be edited."
          label="Audit log"
          gridId="audit"
          fillHeight
          query={paged.query}
          columns={columns}
          pages={paged.pages}
          infinite={paged.infinite}
          paginationMode={paged.paginationMode}
          onPaginationModeChange={paged.setPaginationMode}
          scrollResetKey={paged.scrollResetKey}
          toolbarExtra={
            <SelectField
              compact
              className="w-44"
              label="About"
              empty="Everything"
              options={ENTITIES}
              value={values.entity ?? ''}
              onChange={(event) => set({ entity: event.target.value })}
            />
          }
          extraFilters={{
            activeCount: chips.length,
            onClear: clearAll,
            render: (close) => (
              <div className="grid gap-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <TextField
                    label="From"
                    type="date"
                    value={from ?? ''}
                    onChange={(event) => set({ from: event.target.value })}
                  />
                  <TextField
                    label="To"
                    type="date"
                    value={to ?? ''}
                    onChange={(event) => set({ to: event.target.value })}
                  />
                </div>
                <DateRangePresets
                  from={from}
                  to={to}
                  onSelect={({ from: nextFrom, to: nextTo }) => set({ from: nextFrom, to: nextTo })}
                />
                {can('users.manage') ? (
                  <SelectField
                    label="User"
                    empty="Anyone"
                    options={userOptions}
                    value={actorId ?? ''}
                    onChange={(event) => set({ actorId: event.target.value })}
                  />
                ) : (
                  <TextField
                    label="User ID"
                    placeholder="UUID of a user"
                    value={values.actorId ?? ''}
                    error={
                      values.actorId && !actorId
                        ? 'Enter a complete user UUID to filter.'
                        : undefined
                    }
                    onChange={(event) => set({ actorId: event.target.value.trim() })}
                  />
                )}
                <TextField
                  label="Record ID"
                  placeholder="Order, customer, import, or user ID"
                  value={values.entityId ?? ''}
                  onChange={(event) => set({ entityId: event.target.value.trim() })}
                />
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
          pageSize={{
            value: limit,
            onChange: (nextLimit) => set({ limit: String(nextLimit) }),
          }}
          empty={<Empty illustration="no-filter-results" title="No entries match" />}
        />
      </Panel>
    </ViewportPage>
  );
}
