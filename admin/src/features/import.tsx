'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { IMPORT_FIELDS, REQUIRED_IMPORT_FIELDS, type ImportField } from '@crm/domain';
import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Loading, Notice, Tag } from '@/components/ui/feedback';
import { CheckField, TextField } from '@/components/ui/field';
import { useAction, useApi, usePaginatedApi } from '@/lib/api';
import { formatNumber, plural } from '@/lib/format';
import { useSession } from '@/lib/session';
import { IMPORT_STATUS, type ImportItem } from './imports';

type Row = ResponseOf<typeof api.imports.rows>['items'][number];

const isWorking = (status: ImportItem['status']) =>
  status === 'uploaded' || status === 'committing';
const AFFECTED = ['orders', 'customers', 'exceptions', 'reports'];
const FIELD_LABELS: Readonly<Record<ImportField, string>> = {
  name: 'Customer name',
  status: 'Service status',
  products: 'Products',
  payout: 'Pay status',
  accountNumber: 'Account number',
  orderNumber: 'Order number',
  phone: 'Phone',
  installDate: 'Install date',
  saleDate: 'Sale date',
  email: 'Email',
  address: 'Address',
  agent: 'Agent',
  source: 'Source',
  ref: 'Ref',
  notes: 'Notes',
};
const ACTION_LABELS = { create: 'New order', update: 'Update', unchanged: 'No change' } as const;

const columns: ColumnDef<Row>[] = [
  {
    id: 'row',
    header: 'Row',
    accessorKey: 'rowNumber',
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => row.original.rowNumber,
  },
  {
    id: 'name',
    header: 'Customer',
    accessorKey: 'name',
    meta: { hideable: false, filterVariant: 'text' },
    cell: ({ row: { original: row } }) =>
      row.orderId ? (
        <Link href={`/orders/${row.orderId}`} className="text-primary hover:underline">
          {row.name || 'Order'}
        </Link>
      ) : (
        row.name || '—'
      ),
  },
  {
    id: 'action',
    header: 'Result',
    accessorFn: (row) =>
      row.status === 'error' ? 'Skipped' : row.action ? ACTION_LABELS[row.action] : '',
    meta: {
      filterVariant: 'multiSelect',
      filterOptions: [
        ['New order', 'New order'],
        ['Update', 'Update'],
        ['No change', 'No change'],
        ['Skipped', 'Skipped'],
      ],
    },
    cell: ({ row: { original: row } }) =>
      row.status === 'error' ? (
        <Tag tone="critical">Skipped</Tag>
      ) : (
        row.action && ACTION_LABELS[row.action]
      ),
  },
  {
    id: 'issues',
    header: 'To check',
    accessorFn: (row) => row.issues.map((i) => i.message).join(' '),
    meta: { filterVariant: 'text' },
    cell: ({ row }) => (
      <ul className="grid max-w-2xl gap-0.5">
        {row.original.issues.map((issue) => (
          <li
            key={`${issue.code}-${issue.field}-${issue.message}`}
            className={issue.severity === 'error' ? 'text-critical' : 'text-muted'}
          >
            {issue.message}
          </li>
        ))}
      </ul>
    ),
  },
];

export function ImportPage({ id }: { id: string }) {
  const queries = useQueryClient();
  const {
    data: item,
    error,
    refetch,
  } = useApi(
    api.imports.get,
    { params: { id } },
    {
      refetchInterval: ({ state }) => (state.data && isWorking(state.data.status) ? 1500 : false),
    },
  );
  const status = item?.status;
  const prevStatus = useRef<ImportItem['status'] | undefined>(undefined);
  // The worker saves orders in the background, so refresh other views when status enters committed.
  useEffect(() => {
    const previous = prevStatus.current;
    prevStatus.current = status;
    if (previous !== undefined && previous !== 'committed' && status === 'committed') {
      for (const tag of AFFECTED) void queries.invalidateQueries({ queryKey: [tag] });
    }
  }, [queries, status]);
  if (error && !item) {
    return (
      <Page title="Import" back={{ href: '/imports', label: 'Imports' }}>
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      </Page>
    );
  }
  if (!item) return <Loading />;
  const [label, tone] = IMPORT_STATUS[item.status];
  return (
    <Page
      title={item.fileName}
      back={{ href: '/imports', label: 'Imports' }}
      about={
        <span className="flex items-center gap-2">
          <Tag tone={tone}>{label}</Tag>
          {plural(item.rowCount, 'row')}
        </span>
      }
      actions={<RollbackButton item={item} />}
    >
      {item.error && <Notice tone="critical">{item.error}</Notice>}
      {isWorking(item.status) && (
        <Notice tone="neutral">
          {item.status === 'uploaded'
            ? 'The rows are being checked. This page updates by itself.'
            : `${formatNumber(item.committedRows)} of ${formatNumber(item.rowCount)} rows saved. You can leave this page.`}
        </Notice>
      )}
      {item.status === 'parsed' && <Mapping key={item.version} item={item} />}
      {['previewed', 'committing', 'committed'].includes(item.status) && <Result item={item} />}
      {!isWorking(item.status) && item.status !== 'parsed' && (
        <Rows key={item.status} importId={item.id} />
      )}
    </Page>
  );
}

function Result({ item }: { item: ImportItem }) {
  const { can } = useSession();
  const [isAccepted, setAccepted] = useState(false);
  const commit = useAction(api.imports.commit, ['imports']);
  const { counts } = item;
  const mayAccept = can('policies.manage');
  const isReady = item.status === 'previewed';
  return (
    <Panel title={isReady ? 'Result of the check' : 'Result'}>
      <div className="grid justify-items-start gap-4">
        <ul className="flex flex-wrap gap-x-8 gap-y-2">
          <li>{plural(counts.create, 'new order')}</li>
          <li>{plural(counts.update, 'update')}</li>
          <li>{formatNumber(counts.unchanged)} without change</li>
          <li>{plural(counts.warnings, 'row')} to check later</li>
          <li className={counts.errors > 0 ? 'font-semibold text-critical' : undefined}>
            {plural(counts.errors, 'row')} skipped
          </li>
        </ul>
        {isReady && item.usesUnconfirmedPolicy && (
          <Notice>
            <p>
              Some pay values, such as PAY2 or RENEW, have a meaning that the business has not
              confirmed. They follow the current business rules.
            </p>
            {mayAccept ? (
              <div className="mt-2">
                <CheckField
                  label="Save with the current meaning"
                  checked={isAccepted}
                  onChange={(event) => setAccepted(event.target.checked)}
                />
              </div>
            ) : (
              <p className="mt-1">A Super Admin must save this file.</p>
            )}
          </Notice>
        )}
        {isReady && can('imports.run') && (
          <Button
            variant="primary"
            pending={commit.isPending}
            disabled={item.usesUnconfirmedPolicy && !isAccepted}
            onClick={() =>
              commit.mutate({
                request: { params: { id: item.id }, body: { acceptUnconfirmed: isAccepted } },
              })
            }
          >
            {item.committedRows > 0 ? 'Continue saving' : 'Save as orders'}
          </Button>
        )}
        <ErrorNotice error={commit.error} />
      </div>
    </Panel>
  );
}

function Rows({ importId }: { importId: string }) {
  const [status, setStatus] = useState<'' | 'valid' | 'warning' | 'error' | 'committed'>('');
  const [limit, setLimit] = useState(50);
  const filterKey = `${status}:${limit}`;
  const paged = usePaginatedApi(
    api.imports.rows,
    {
      params: { id: importId },
      query: { limit, ...(status && { status }) },
    },
    { filterKey },
  );
  return (
    <Panel flush>
      <DataTable
        title="Rows"
        label="Rows of the file"
        gridId="import-rows"
        maxHeight="max-h-[34rem]"
        query={paged.query}
        columns={columns}
        pages={paged.pages}
        infinite={paged.infinite}
        paginationMode={paged.paginationMode}
        onPaginationModeChange={paged.setPaginationMode}
        scrollResetKey={paged.scrollResetKey}
        segments={{
          label: 'Row status',
          value: status,
          items: [
            { value: '', label: 'All' },
            { value: 'valid', label: 'Valid' },
            { value: 'warning', label: 'To check' },
            { value: 'error', label: 'Skipped' },
            { value: 'committed', label: 'Saved' },
          ],
          onChange: (next) => setStatus(next as typeof status),
        }}
        pageSize={{ value: limit, onChange: setLimit }}
        empty={<Empty title="No rows here" />}
      />
    </Panel>
  );
}

/** Names the column for each field that the header row did not make clear. */
function Mapping({ item }: { item: ImportItem }) {
  const save = useAction(api.imports.setMapping, ['imports'], () => {
    toast.success('Columns saved');
  });
  const columnOf = Object.fromEntries(
    Object.entries(item.mapping).map(([column, field]) => [field, column]),
  );
  return (
    <Panel title="Name the columns">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const mapping = Object.fromEntries(
            IMPORT_FIELDS.flatMap((field) => {
              const column = String(form.get(field) ?? '').trim();
              return column ? [[column, field] as const] : [];
            }),
          );
          save.mutate({ request: { params: { id: item.id }, body: { mapping } } });
        }}
      >
        <p className="max-w-prose">
          Not found in the file: {item.missingColumns.map((f) => FIELD_LABELS[f]).join(', ')}. Type
          the column name exactly as it is in the first row of the file.
        </p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {IMPORT_FIELDS.map((field) => (
            <TextField
              key={field}
              label={FIELD_LABELS[field]}
              name={field}
              defaultValue={columnOf[field] ?? ''}
              required={REQUIRED_IMPORT_FIELDS.includes(field)}
            />
          ))}
        </div>
        <ErrorNotice error={save.error} />
        <Button
          type="submit"
          variant="primary"
          pending={save.isPending}
          className="justify-self-start"
        >
          Check the rows
        </Button>
      </form>
    </Panel>
  );
}

function RollbackButton({ item }: { item: ImportItem }) {
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  const undo = useAction(api.imports.rollback, ['imports', ...AFFECTED], () => {
    setOpen(false);
    toast.success('Import undone');
  });
  const isUndoable =
    item.status === 'committed' || (item.status === 'previewed' && item.committedRows > 0);
  if (!can('imports.run') || !isUndoable) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}>Undo import</Button>
      <Dialog
        title={`Undo ${item.fileName}?`}
        description="New orders from this file are removed, and updated orders return to their earlier status. This works for 7 days, while nobody has changed these orders."
        open={open}
        onClose={() => setOpen(false)}
      >
        <ErrorNotice error={undo.error} />
        <Button
          variant="danger"
          pending={undo.isPending}
          onClick={() => undo.mutate({ request: { params: { id: item.id } } })}
        >
          Undo import
        </Button>
      </Dialog>
    </>
  );
}
