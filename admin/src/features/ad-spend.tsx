'use client';

import { api, MAX_AD_SPEND_MONTHS, toHttpRequest, type ResponseOf } from '@crm/contracts';
import { addMonths, isIsoMonth, parseSpendAmount } from '@crm/domain';
import type { ColumnDef } from '@tanstack/react-table';
import { Download, FileUp, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { DataTable, type GridSegmentGroup } from '@/components/data-table';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Notice, Tag } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';
import { formatMoney, formatNumber, plural } from '@/lib/format';
import { useReferenceOptions } from '@/lib/reference';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';
import { formatMonth, Money } from './agent-pay-parts';

type Report = ResponseOf<typeof api.adSpend.performance>;
type MonthRow = Report['rows'][number];
type SourceRow = Report['sources'][number];
type Figures = Report['total'];
type Entry = ResponseOf<typeof api.adSpend.list>['items'][number];
type ImportResult = ResponseOf<typeof api.adSpend.importCsv>;
type View = 'sources' | 'months' | 'entries';

const REFRESH = [api.adSpend.list.tag] as const;
const RANGE_KEYS = ['from', 'to'] as const;
/** The range shown when the address names none: the last six months. */
const DEFAULT_MONTHS = 6;
const MAX_FILE_BYTES = 1_000_000;

/** A cost, or why there is none: nothing spent, or no orders to divide by. */
const cost = (cents: number | null, spendCents: number) =>
  cents !== null ? (
    <Money cents={cents} />
  ) : (
    <span className="text-muted">{spendCents === 0 ? 'No spend' : 'No orders'}</span>
  );

/** The columns every report row shares, whatever it is grouped by. */
function figureColumns<Row extends Figures>(): ColumnDef<Row>[] {
  const count = (id: 'sales' | 'installs', header: string): ColumnDef<Row> => ({
    id,
    header,
    accessorFn: (row) => row[id],
    meta: { numeric: true },
    cell: ({ getValue }) => (
      <span className="tabular-nums">{formatNumber(getValue<number>())}</span>
    ),
  });
  return [
    {
      id: 'spend',
      header: 'Spend',
      accessorFn: (row) => row.spendCents,
      meta: { numeric: true },
      cell: ({ row }) => <Money cents={row.original.spendCents} strong />,
    },
    count('sales', 'Sales'),
    count('installs', 'Installs'),
    {
      id: 'costPerSale',
      header: 'Cost per sale',
      accessorFn: (row) => row.costPerSaleCents,
      meta: { numeric: true },
      cell: ({ row }) => cost(row.original.costPerSaleCents, row.original.spendCents),
    },
    {
      id: 'costPerInstall',
      header: 'Cost per install',
      accessorFn: (row) => row.costPerInstallCents,
      meta: { numeric: true },
      cell: ({ row }) => cost(row.original.costPerInstallCents, row.original.spendCents),
    },
  ];
}

/** The range in the address, checked; otherwise the last six months. */
function useRange() {
  const { today } = useSession();
  const { values, set } = useFilters(RANGE_KEYS);
  const current = today.slice(0, 7);
  const to = values.to && isIsoMonth(values.to) ? values.to : current;
  const earliest = addMonths(to, -(MAX_AD_SPEND_MONTHS - 1));
  const asked = values.from && isIsoMonth(values.from) ? values.from : null;
  const from =
    asked && asked <= to && asked >= earliest ? asked : addMonths(to, -(DEFAULT_MONTHS - 1));
  return { from, to, current, set };
}

/** Ad spend per lead source and month, and what each sale and install cost. */
export function AdSpendPage() {
  const { can } = useSession();
  const { from, to, current, set } = useRange();
  const canManage = can('ad_spend.manage');
  const range = { query: { from, to } };
  const report = useApi(api.adSpend.performance, range);
  const entries = useApi(api.adSpend.list, range);
  const [view, setView] = useState<View>('sources');
  const [editing, setEditing] = useState<Entry | 'new' | null>(null);
  const [removing, setRemoving] = useState<Entry | null>(null);
  const [importing, setImporting] = useState(false);

  const sourceColumns = useMemo<ColumnDef<SourceRow>[]>(
    () => [
      {
        id: 'source',
        header: 'Source',
        accessorFn: (row) => row.source.name,
        meta: { hideable: false },
        cell: ({ getValue }) => <span className="font-semibold">{getValue<string>()}</span>,
      },
      ...figureColumns<SourceRow>(),
    ],
    [],
  );
  const monthColumns = useMemo<ColumnDef<MonthRow>[]>(
    () => [
      {
        id: 'month',
        header: 'Month',
        accessorFn: (row) => row.month,
        meta: { hideable: false },
        cell: ({ getValue }) => formatMonth(getValue<string>()),
      },
      {
        id: 'source',
        header: 'Source',
        accessorFn: (row) => row.source.name,
        cell: ({ getValue }) => <span className="font-semibold">{getValue<string>()}</span>,
      },
      ...figureColumns<MonthRow>(),
    ],
    [],
  );
  const entryColumns = useMemo<ColumnDef<Entry>[]>(
    () => [
      {
        id: 'month',
        header: 'Month',
        accessorFn: (row) => row.month,
        meta: { hideable: false },
        cell: ({ getValue }) => formatMonth(getValue<string>()),
      },
      {
        id: 'source',
        header: 'Source',
        accessorFn: (row) => row.source.name,
        cell: ({ getValue }) => <span className="font-semibold">{getValue<string>()}</span>,
      },
      {
        id: 'amount',
        header: 'Spend',
        accessorFn: (row) => row.amountCents,
        meta: { numeric: true },
        cell: ({ row }) => <Money cents={row.original.amountCents} strong />,
      },
      {
        id: 'note',
        header: 'Note',
        accessorFn: (row) => row.note ?? '',
        cell: ({ getValue }) => <span className="text-muted">{getValue<string>()}</span>,
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: '',
              enableSorting: false,
              meta: { hideable: false, pinned: 'right' as const },
              cell: ({ row: { original } }: { row: { original: Entry } }) => (
                <span className="flex justify-end gap-1">
                  <Button
                    variant="quiet"
                    className="h-7 px-2 text-xs"
                    aria-label={`Change the spend of ${original.source.name}, ${formatMonth(original.month)}`}
                    onClick={() => setEditing(original)}
                  >
                    Change
                  </Button>
                  <Button
                    variant="quiet"
                    className="h-7 px-2 text-xs"
                    aria-label={`Remove the spend of ${original.source.name}, ${formatMonth(original.month)}`}
                    onClick={() => setRemoving(original)}
                  >
                    Remove
                  </Button>
                </span>
              ),
            } satisfies ColumnDef<Entry>,
          ]
        : []),
    ],
    [canManage],
  );

  const segments: GridSegmentGroup = {
    label: 'Ad spend views',
    value: view,
    onChange: (value) => setView(value as View),
    items: [
      { value: 'sources', label: 'By source' },
      { value: 'months', label: 'By month' },
      { value: 'entries', label: 'Amounts entered' },
    ],
  };
  const reportQuery = <Row,>(items: Row[] | undefined) => ({
    data: items && { items },
    error: report.error,
    isPending: report.isPending,
    isPlaceholderData: report.isPlaceholderData,
    isFetching: report.isFetching,
    refetch: report.refetch,
  });
  const total = report.data?.total;
  const subtitle = `${formatMonth(from)} to ${formatMonth(to)}. Each month's spend is divided by the orders sold that month and by those installed that month.`;

  return (
    <ViewportPage>
      <header className="flex shrink-0 flex-wrap items-end justify-between gap-3">
        <div className="grid gap-0.5">
          <h1>Ad spend</h1>
          <p className="max-w-prose text-xs text-muted">
            What each lead source cost per sale and per install.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <TextField
            compact
            label="From"
            type="month"
            className="w-40"
            value={from}
            max={to}
            onChange={(event) => {
              if (isIsoMonth(event.target.value)) set({ from: event.target.value });
            }}
          />
          <TextField
            compact
            label="To"
            type="month"
            className="w-40"
            value={to}
            max={current}
            onChange={(event) => {
              if (isIsoMonth(event.target.value)) set({ to: event.target.value });
            }}
          />
          {can('reports.export') && (
            <Button asChild variant="secondary">
              <a href={`/api/v1${toHttpRequest(api.adSpend.performanceCsv, range).url}`} download>
                <Download aria-hidden />
                Export
              </a>
            </Button>
          )}
          {canManage && (
            <>
              <Button variant="secondary" onClick={() => setImporting(true)}>
                <FileUp aria-hidden />
                Import a file
              </Button>
              <Button variant="primary" onClick={() => setEditing('new')}>
                <Plus aria-hidden />
                Add spend
              </Button>
            </>
          )}
        </div>
      </header>

      {total && (
        <dl className="grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-5">
          <Figure label="Spend" value={formatMoney(total.spendCents)} />
          <Figure label="Sales" value={formatNumber(total.sales)} />
          <Figure label="Installs" value={formatNumber(total.installs)} />
          <Figure
            label="Cost per sale"
            value={total.costPerSaleCents === null ? '—' : formatMoney(total.costPerSaleCents)}
          />
          <Figure
            label="Cost per install"
            value={
              total.costPerInstallCents === null ? '—' : formatMoney(total.costPerInstallCents)
            }
          />
        </dl>
      )}

      <Panel flush fillHeight>
        {view === 'sources' && (
          <DataTable
            fillHeight
            segments={segments}
            title="By source"
            subtitle={subtitle}
            label="Ad performance by source"
            gridId="ad-spend-sources"
            query={reportQuery(report.data?.sources)}
            columns={sourceColumns}
            getRowId={(row) => row.source.id}
            empty={<NoSpend canManage={canManage} />}
          />
        )}
        {view === 'months' && (
          <DataTable
            fillHeight
            segments={segments}
            title="By month"
            subtitle={subtitle}
            label="Ad performance by month and source"
            gridId="ad-spend-months"
            query={reportQuery(report.data?.rows)}
            columns={monthColumns}
            getRowId={(row) => `${row.month}-${row.source.id}`}
            empty={<NoSpend canManage={canManage} />}
          />
        )}
        {view === 'entries' && (
          <DataTable
            fillHeight
            segments={segments}
            title="Amounts entered"
            subtitle="One amount per source and month. Every change is kept in the audit log."
            label="Ad spend amounts"
            gridId="ad-spend-entries"
            query={{
              data: entries.data,
              error: entries.error,
              isPending: entries.isPending,
              isPlaceholderData: entries.isPlaceholderData,
              isFetching: entries.isFetching,
              refetch: entries.refetch,
            }}
            columns={entryColumns}
            getRowId={(row) => row.id}
            empty={<NoSpend canManage={canManage} />}
          />
        )}
      </Panel>

      {editing && (
        <SpendDialog
          entry={editing === 'new' ? null : editing}
          defaultMonth={to}
          maxMonth={current}
          onClose={() => setEditing(null)}
        />
      )}
      {removing && <RemoveDialog entry={removing} onClose={() => setRemoving(null)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </ViewportPage>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="glass-panel rounded-2xl border px-4 py-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function NoSpend({ canManage }: { canManage: boolean }) {
  return (
    <Empty
      illustration="no-data"
      title="No ad spend in these months"
      description={
        canManage
          ? 'Add what each source cost per month, or import a file of month, source and amount.'
          : 'Nobody has entered ad spend for these months.'
      }
    />
  );
}

function SpendDialog({
  entry,
  defaultMonth,
  maxMonth,
  onClose,
}: {
  entry: Entry | null;
  defaultMonth: string;
  maxMonth: string;
  onClose: () => void;
}) {
  const { sources } = useReferenceOptions({ activeOnly: true });
  const [amountError, setAmountError] = useState<string | undefined>();
  const create = useAction(api.adSpend.create, REFRESH, () => {
    toast.success('Ad spend saved');
    onClose();
  });
  const update = useAction(api.adSpend.update, REFRESH, () => {
    toast.success('Ad spend changed');
    onClose();
  });
  const action = entry ? update : create;
  return (
    <Dialog
      title={
        entry
          ? `Change the spend of ${entry.source.name}, ${formatMonth(entry.month)}`
          : 'Add ad spend'
      }
      open
      onClose={onClose}
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const read = (name: string) => String(form.get(name) ?? '').trim();
          const amountCents = parseSpendAmount(read('amount'));
          if (amountCents === null) {
            setAmountError('Use dollars up to $10,000,000, for example 1200 or 1,200.50');
            return;
          }
          setAmountError(undefined);
          const note = read('note') || null;
          if (entry) {
            update.mutate({
              request: { params: { id: entry.id }, body: { amountCents, note } },
              version: entry.version,
            });
          } else {
            create.mutate({
              request: {
                body: { sourceId: read('sourceId'), month: read('month'), amountCents, note },
              },
            });
          }
        }}
      >
        {!entry && (
          <>
            <SelectField label="Source" name="sourceId" options={sources} required />
            <TextField
              label="Month"
              name="month"
              type="month"
              defaultValue={defaultMonth}
              max={maxMonth}
              required
            />
          </>
        )}
        <TextField
          label="Spend"
          name="amount"
          inputMode="decimal"
          defaultValue={entry ? dollarText(entry.amountCents) : ''}
          hint="In dollars, for example 1200 or 1,200.50."
          error={amountError}
          required
        />
        <TextField label="Note" name="note" maxLength={1000} defaultValue={entry?.note ?? ''} />
        <ErrorNotice error={action.error} />
        <Button type="submit" variant="primary" pending={action.isPending}>
          {entry ? 'Save change' : 'Add spend'}
        </Button>
      </form>
    </Dialog>
  );
}

function RemoveDialog({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const remove = useAction(api.adSpend.update, REFRESH, () => {
    toast.success('Ad spend removed');
    onClose();
  });
  return (
    <Dialog
      title={`Remove the spend of ${entry.source.name}, ${formatMonth(entry.month)}?`}
      description={`${formatMoney(entry.amountCents)} leaves the reports. It stays in the audit log.`}
      open
      onClose={onClose}
    >
      <ErrorNotice error={remove.error} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Keep it
        </Button>
        <Button
          variant="primary"
          pending={remove.isPending}
          onClick={() =>
            remove.mutate({
              request: { params: { id: entry.id }, body: { removed: true } },
              version: entry.version,
            })
          }
        >
          Remove spend
        </Button>
      </div>
    </Dialog>
  );
}

/** Whole cents as "1200.50" for a field, without float arithmetic. */
const dollarText = (cents: number): string =>
  `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

const ACTION_LABELS = { create: 'New', update: 'Changes', same: 'No change' } as const;

/**
 * Reads a CSV file in the browser and sends its text to be checked. Nothing is saved until the
 * preview has no problems and the person applies it.
 */
function ImportDialog({ onClose }: { onClose: () => void }) {
  const [csv, setCsv] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | undefined>();
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const check = useAction(api.adSpend.importCsv, [], setPreview);
  const apply = useAction(api.adSpend.importCsv, REFRESH, (result) => {
    toast.success(
      `${plural(result.created, 'amount')} added, ${plural(result.updated, 'amount')} changed`,
    );
    onClose();
  });
  const problems = preview?.rows.filter((row) => row.problem !== null) ?? [];
  const changes = preview?.rows.filter((row) => row.action === 'create' || row.action === 'update');
  return (
    <Dialog
      title="Import ad spend"
      description="A CSV file with a month, a source and an amount column, such as an export from Meta or Google with those columns. Sources are matched on their code or name."
      open
      onClose={onClose}
    >
      <TextField
        label="File"
        type="file"
        accept=".csv,text/csv"
        error={fileError}
        onChange={(event) => {
          const file = event.target.files?.[0];
          setPreview(null);
          setCsv(null);
          check.reset();
          apply.reset();
          if (!file) return;
          if (file.size > MAX_FILE_BYTES) {
            setFileError('The file is larger than 1 MB.');
            return;
          }
          setFileError(undefined);
          file
            .text()
            .then((text) => {
              setCsv(text);
              check.mutate({ request: { body: { csv: text, apply: false } } });
            })
            .catch(() => setFileError('The file could not be read. Choose it again.'));
        }}
      />
      <ErrorNotice
        error={check.error}
        onRetry={csv ? () => check.mutate({ request: { body: { csv, apply: false } } }) : undefined}
      />
      {preview && (
        <div className="grid gap-3">
          {problems.length > 0 ? (
            <Notice tone="warning">
              {plural(problems.length, 'row')} cannot be read. Fix them in the file and choose it
              again; nothing is saved until every row reads.
            </Notice>
          ) : (
            <p className="text-sm">
              {changes?.length
                ? `${plural(changes.length, 'amount')} will be added or changed.`
                : 'Every amount in the file is already saved.'}
            </p>
          )}
          <div className="max-h-72 overflow-y-auto rounded-xl border">
            <table className="w-full text-sm">
              <caption className="sr-only">What each row of the file does</caption>
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Line</th>
                  <th className="px-3 py-2 font-medium">Month</th>
                  <th className="px-3 py-2 font-medium">Source</th>
                  <th className="px-3 py-2 text-right font-medium">Spend</th>
                  <th className="px-3 py-2 font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={row.line} className="border-t">
                    <td className="px-3 py-1.5 tabular-nums">{row.line}</td>
                    <td className="px-3 py-1.5">{row.month ? formatMonth(row.month) : '—'}</td>
                    <td className="px-3 py-1.5">{row.source?.name ?? '—'}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {row.amountCents === null ? '—' : formatMoney(row.amountCents)}
                    </td>
                    <td className="px-3 py-1.5">
                      {row.problem ? (
                        <span className="text-critical">{row.problem}</span>
                      ) : row.action ? (
                        <Tag tone={row.action === 'same' ? undefined : 'good'}>
                          {ACTION_LABELS[row.action]}
                          {row.action === 'update' &&
                            row.previousCents !== null &&
                            ` from ${formatMoney(row.previousCents)}`}
                        </Tag>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <ErrorNotice error={apply.error} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          pending={apply.isPending}
          disabled={!csv || !preview || problems.length > 0 || check.isPending}
          onClick={() => {
            if (csv) apply.mutate({ request: { body: { csv, apply: true } } });
          }}
        >
          Apply
        </Button>
      </div>
    </Dialog>
  );
}
