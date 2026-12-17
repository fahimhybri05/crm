'use client';

import { api, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/components/data-table';
import { Page, Panel } from '@/components/page';
import { Empty } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { useApi } from '@/lib/api';
import { formatMoney, formatTime, humanize } from '@/lib/format';
import { useFilters, usePages } from '@/lib/use-filters';

type Entry = ResponseOf<typeof api.audit.list>['items'][number];

const FILTERS = ['entity', 'from', 'to'] as const;
const ENTITIES = [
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
] as const;

const columns: ColumnDef<Entry>[] = [
  {
    id: 'at',
    header: 'When',
    cell: ({ row }) => <span className="whitespace-nowrap">{formatTime(row.original.at)}</span>,
  },
  {
    id: 'actor',
    header: 'Who',
    cell: ({ row: { original: entry } }) => (
      <div>
        {entry.actor}
        {entry.ip && <div className="text-muted">{entry.ip}</div>}
      </div>
    ),
  },
  { id: 'action', header: 'What', cell: ({ row }) => humanize(row.original.action) },
  {
    id: 'diff',
    header: 'Details',
    cell: ({ row: { original: entry } }) => (
      <div className="max-w-xl min-w-60 break-words">
        <Details diff={entry.diff} />
        <div className="text-sm text-muted">{entry.entityId}</div>
      </div>
    ),
  },
];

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
  const { values, set } = useFilters(FILTERS);
  const pages = usePages(JSON.stringify(values));
  const query = useApi(api.audit.list, {
    query: { ...values, ...(pages.cursor && { cursor: pages.cursor }) },
  });
  return (
    <Page title="Audit log" about="Every change, who made it and when. It cannot be edited.">
      <Panel flush>
        <div className="grid gap-3 border-b p-4 sm:grid-cols-3">
          <SelectField
            label="About"
            empty="Everything"
            options={ENTITIES}
            value={values.entity ?? ''}
            onChange={(event) => set({ entity: event.target.value })}
          />
          {(['from', 'to'] as const).map((name) => (
            <TextField
              key={name}
              label={humanize(name)}
              type="date"
              value={values[name] ?? ''}
              onChange={(event) => set({ [name]: event.target.value })}
            />
          ))}
        </div>
        <DataTable
          label="Audit log"
          query={query}
          columns={columns}
          pages={pages}
          empty={<Empty title="No entries match" />}
        />
      </Panel>
    </Page>
  );
}
