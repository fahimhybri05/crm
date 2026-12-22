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
import { formatMonth } from './agent-pay-parts';
import { IMPORT_STATUS, type ImportItem } from './imports';

type Row = ResponseOf<typeof api.imports.rows>['items'][number];
type Report = ResponseOf<typeof api.imports.report>;
type CountRow = Report['statuses'][number];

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
    if (previous === undefined || previous === status) return;
    if (status === 'committed') {
      for (const tag of AFFECTED) void queries.invalidateQueries({ queryKey: [tag] });
    }
  }, [queries, status]);
  const itemVersion = item?.version;
  // A re-check can finish between two polls without a visible change of status, so follow the version.
  useEffect(() => {
    if (itemVersion === undefined) return;
    void queries.invalidateQueries({ queryKey: ['imports', api.imports.report.path] });
  }, [queries, itemVersion]);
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
          {item.saleMonth && <span>for {formatMonth(item.saleMonth)}</span>}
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
      {['previewed', 'committed'].includes(item.status) && <DryRunReport item={item} />}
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

const UNRESOLVED_LABELS: Readonly<Record<Report['unresolved'][number]['field'], string>> = {
  agent: 'Agent',
  source: 'Source',
  status: 'Service status',
  payout: 'Pay status',
  products: 'Product',
};

const statusLabel = (status: string): string =>
  status === '' ? 'Blank' : (status.charAt(0).toUpperCase() + status.slice(1)).replace(/_/g, ' ');

/** Counts per month and status, and what the file has that the CRM does not know. */
function DryRunReport({ item }: { item: ImportItem }) {
  const { data: report, error, refetch } = useApi(api.imports.report, { params: { id: item.id } });
  if (error && !report) return <ErrorNotice error={error} onRetry={() => void refetch()} />;
  if (!report?.checked) return null;
  return (
    <Panel title={report.committed ? 'Count check' : 'Dry-run report'}>
      <div className="grid gap-5">
        {report.committed &&
          (report.matches ? (
            <Notice tone="good">Every count matches the file.</Notice>
          ) : (
            <Notice tone="warning">
              Some counts differ from the file. Skipped rows, and rows that matched an order already
              further along, explain most differences. Check them before signing off.
            </Notice>
          ))}
        <ul className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <li>
            {plural(report.duplicateRows, 'row')} share an account or order number with another row
          </li>
          <li>{plural(report.existingMatches, 'row')} match an order already in the CRM</li>
        </ul>
        <div className="grid gap-5 lg:grid-cols-2">
          <CountTable caption="By service status" rows={report.statuses} />
          <CountTable caption="By pay status" rows={report.payouts} />
        </div>
        {report.unresolved.length > 0 && <Unresolved item={item} report={report} />}
      </div>
    </Panel>
  );
}

function CountTable({ caption, rows }: { caption: string; rows: CountRow[] }) {
  const saved = rows.some((row) => row.imported !== null);
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <caption className="px-3 pt-2 text-left font-semibold">{caption}</caption>
        <thead className="text-left text-xs text-muted">
          <tr>
            <th className="px-3 py-2 font-medium">Sale month</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 text-right font-medium">In file</th>
            {saved && <th className="px-3 py-2 text-right font-medium">Saved</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.month}|${row.status}`} className="border-t">
              <td className="px-3 py-1.5">{row.month ? formatMonth(row.month) : 'No date'}</td>
              <td className="px-3 py-1.5">{statusLabel(row.status)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{formatNumber(row.source)}</td>
              {saved && (
                <td className="px-3 py-1.5 text-right tabular-nums">
                  {row.matches === false ? (
                    <Tag tone="critical">{formatNumber(row.imported ?? 0)}</Tag>
                  ) : (
                    formatNumber(row.imported ?? 0)
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Lists values the CRM does not know, and offers placeholder agents for unknown agent names. */
function Unresolved({ item, report }: { item: ImportItem; report: Report }) {
  const { can } = useSession();
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [isConfirming, setConfirming] = useState(false);
  const create = useAction(api.imports.createPlaceholderAgents, ['imports', 'reference'], () => {
    setConfirming(false);
    setChosen([]);
    toast.success('Agents added. The rows are being checked again.');
  });
  const mayAdd =
    can('reference.manage') &&
    can('imports.upload') &&
    item.status === 'previewed' &&
    item.committedRows === 0;
  const agents = report.unresolved.filter(
    (entry) => entry.field === 'agent' && entry.placeholderCode,
  );
  return (
    <div className="grid gap-3">
      <h3 className="font-semibold">Not found in the CRM</h3>
      <p className="max-w-prose text-sm text-muted">
        Rows with an unknown agent, source or status are skipped. Add the missing records, or fix
        the file and upload it again. Unknown products and pay statuses only open a check.
      </p>
      <div className="max-h-80 overflow-y-auto rounded-xl border">
        <table className="w-full text-sm">
          <caption className="sr-only">Values of the file that match nothing in the CRM</caption>
          <thead className="text-left text-xs text-muted">
            <tr>
              {mayAdd && agents.length > 0 && (
                <th className="w-10 px-3 py-2 font-medium">
                  <span className="sr-only">Add</span>
                </th>
              )}
              <th className="px-3 py-2 font-medium">Field</th>
              <th className="px-3 py-2 font-medium">Value in the file</th>
              <th className="px-3 py-2 text-right font-medium">Rows</th>
            </tr>
          </thead>
          <tbody>
            {report.unresolved.map((entry) => {
              const isAgent = entry.field === 'agent' && entry.placeholderCode !== null;
              return (
                <tr key={`${entry.field}|${entry.value}`} className="border-t">
                  {mayAdd && agents.length > 0 && (
                    <td className="px-3 py-1.5">
                      {isAgent && (
                        <input
                          type="checkbox"
                          aria-label={`Add ${entry.value} as an inactive agent`}
                          checked={chosen.includes(entry.value)}
                          onChange={(event) =>
                            setChosen((current) =>
                              event.target.checked
                                ? [...current, entry.value]
                                : current.filter((value) => value !== entry.value),
                            )
                          }
                        />
                      )}
                    </td>
                  )}
                  <td className="px-3 py-1.5">{UNRESOLVED_LABELS[entry.field]}</td>
                  <td className="px-3 py-1.5">{entry.value || 'Blank'}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatNumber(entry.rows)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {mayAdd && agents.length > 0 && (
        <Button
          className="justify-self-start"
          disabled={chosen.length === 0}
          onClick={() => setConfirming(true)}
        >
          Add as inactive agents
        </Button>
      )}
      <Dialog
        title={`Add ${plural(chosen.length, 'inactive agent')}?`}
        description="Each name becomes an agent that cannot be chosen for new orders. Its imported orders keep it, and the rows are checked again."
        open={isConfirming}
        onClose={() => setConfirming(false)}
      >
        <ul className="grid gap-1 text-sm">
          {agents
            .filter((entry) => chosen.includes(entry.value))
            .map((entry) => (
              <li key={entry.value}>
                {entry.value} <span className="text-muted">as code {entry.placeholderCode}</span>
              </li>
            ))}
        </ul>
        <ErrorNotice error={create.error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            pending={create.isPending}
            onClick={() =>
              create.mutate({ request: { params: { id: item.id }, body: { names: [...chosen] } } })
            }
          >
            Add agents
          </Button>
        </div>
      </Dialog>
    </div>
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
          const saleMonth = String(form.get('saleMonth') ?? '');
          save.mutate({
            request: {
              params: { id: item.id },
              body: { mapping, saleMonth: saleMonth === '' ? null : saleMonth },
            },
          });
        }}
      >
        <p className="max-w-prose">
          Not found in the file: {item.missingColumns.map((f) => FIELD_LABELS[f]).join(', ')}. Type
          the column name exactly as it is in the first row of the file.
        </p>
        <TextField
          label="Month of the file"
          name="saleMonth"
          type="month"
          pattern="\d{4}-\d{2}"
          placeholder="YYYY-MM"
          defaultValue={item.saleMonth ?? ''}
          className="max-w-xs"
          hint="Fill this in when the file has no sale date column, such as a Notion export. Rows get the first day of the month."
        />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {IMPORT_FIELDS.map((field) => (
            <TextField
              key={field}
              label={FIELD_LABELS[field]}
              name={field}
              defaultValue={columnOf[field] ?? ''}
              required={field !== 'saleDate' && REQUIRED_IMPORT_FIELDS.includes(field)}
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
