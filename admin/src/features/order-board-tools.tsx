'use client';

import {
  api,
  ORDER_EXPORT_COLUMNS,
  type orderFilters,
  toHttpRequest,
  type OrderExportColumn,
  type ResponseOf,
} from '@crm/contracts';
import { ORDER_TYPES } from '@crm/domain';
import { Bookmark, Download, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ErrorNotice, Notice } from '@/components/ui/feedback';
import { CheckField, SelectField, TextArea, TextField, type Option } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';
import { formatNumber } from '@/lib/format';
import { useAssignableOptions, useOrderStatuses } from '@/lib/reference';
import { useSession } from '@/lib/session';

type Filters = z.input<typeof orderFilters>;

const ORDER_TYPE_LABELS: Readonly<Record<(typeof ORDER_TYPES)[number], string>> = {
  residential: 'Residential',
  business: 'Business',
  mobile: 'Mobile',
  '5g': '5G',
};
export const ORDER_TYPE_OPTIONS: Option[] = ORDER_TYPES.map((type) => [
  type,
  ORDER_TYPE_LABELS[type],
]);
export const orderTypeLabel = (type: string | null | undefined) =>
  type ? (ORDER_TYPE_LABELS[type as keyof typeof ORDER_TYPE_LABELS] ?? type) : 'Not set';

/** How many orders match the filters, by what their status means. */
export function OrderCounts({ filters }: { filters: Filters }) {
  const { data } = useApi(api.orders.counts, { query: filters });
  if (!data) return null;
  const parts: [string, number][] = [
    ['open', data.open],
    ['installed', data.installed],
    ['cancelled', data.cancelled],
  ];
  return (
    <p className="text-sm text-muted" aria-live="polite">
      <span className="font-semibold text-ink">{formatNumber(data.total)}</span> orders
      {parts.map(([label, count]) => (
        <span key={label}>
          , {formatNumber(count)} {label}
        </span>
      ))}
    </p>
  );
}

type SavedView = ResponseOf<typeof api.savedViews.list>['items'][number];

/**
 * Picks, saves and removes the user's saved filter sets. The query string holds only the
 * filters already in the address, never the search text.
 */
export function SavedViews({
  page,
  query,
  onApply,
}: {
  page: 'orders' | 'installs';
  query: string;
  onApply: (query: string) => void;
}) {
  const { data } = useApi(api.savedViews.list, { query: { page } });
  const views = useMemo(() => data?.items ?? [], [data]);
  const current = views.find((view) => view.query === query);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<SavedView | null>(null);

  return (
    <div className="flex items-end gap-1.5">
      <SelectField
        label="Saved views"
        compact
        className="w-44"
        empty={views.length > 0 ? 'Saved views' : 'No saved views'}
        options={views.map((view) => [view.id, view.name] as const)}
        value={current?.id ?? ''}
        onChange={(event) => {
          const view = views.find((item) => item.id === event.target.value);
          onApply(view?.query ?? '');
        }}
      />
      {current ? (
        <Button
          className="h-8 px-2 text-xs"
          aria-label={`Remove the saved view ${current.name}`}
          onClick={() => setRemoving(current)}
        >
          <Trash2 aria-hidden />
        </Button>
      ) : (
        <Button
          className="h-8 px-2.5 text-xs"
          disabled={!query}
          title={query ? undefined : 'Pick a filter first'}
          onClick={() => setSaving(true)}
        >
          <Bookmark aria-hidden />
          Save view
        </Button>
      )}
      <SaveViewDialog page={page} query={query} open={saving} onClose={() => setSaving(false)} />
      <RemoveViewDialog view={removing} onClose={() => setRemoving(null)} />
    </div>
  );
}

function SaveViewDialog({
  page,
  query,
  open,
  onClose,
}: {
  page: 'orders' | 'installs';
  query: string;
  open: boolean;
  onClose: () => void;
}) {
  const save = useAction(api.savedViews.create, ['saved-views'], (view) => {
    toast.success(`Saved the view ${view.name}`);
    onClose();
  });
  return (
    <Dialog
      title="Save these filters"
      description="The view keeps the filters and sort, not the search text. Only you see it."
      open={open}
      onClose={() => !save.isPending && onClose()}
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
          if (name) save.mutate({ request: { body: { page, name, query } } });
        }}
      >
        <TextField label="Name" name="name" required maxLength={100} autoFocus />
        <ErrorNotice error={save.error} />
        <Button type="submit" variant="primary" pending={save.isPending}>
          Save view
        </Button>
      </form>
    </Dialog>
  );
}

function RemoveViewDialog({ view, onClose }: { view: SavedView | null; onClose: () => void }) {
  const remove = useAction(api.savedViews.update, ['saved-views'], () => {
    toast.success('Removed the view');
    onClose();
  });
  return (
    <Dialog
      title={view ? `Remove the view "${view.name}"?` : 'Remove the view?'}
      description="Its filters stay as they are on this page."
      open={view !== null}
      onClose={() => !remove.isPending && onClose()}
    >
      <ErrorNotice error={remove.error} />
      <div className="flex justify-end gap-2">
        <Button onClick={onClose} disabled={remove.isPending}>
          Keep it
        </Button>
        <Button
          variant="danger"
          pending={remove.isPending}
          onClick={() =>
            view &&
            remove.mutate({
              request: { params: { id: view.id }, body: { removed: true } },
              version: view.version,
            })
          }
        >
          Remove view
        </Button>
      </div>
    </Dialog>
  );
}

const ALL_EXPORT_COLUMNS = Object.keys(ORDER_EXPORT_COLUMNS) as OrderExportColumn[];

const EXPORT_FORMATS = {
  csv: { label: 'CSV (any spreadsheet)', endpoint: api.reports.exportOrders },
  xlsx: { label: 'Excel workbook (.xlsx)', endpoint: api.reports.exportOrdersXlsx },
} as const;
type ExportFormat = keyof typeof EXPORT_FORMATS;
const FORMAT_OPTIONS: Option[] = Object.entries(EXPORT_FORMATS).map(([key, value]) => [
  key,
  value.label,
]);

/** Downloads the filtered orders as CSV or Excel, with the columns the user picks. */
export function ExportOrders({ filters }: { filters: Filters }) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<ExportFormat>('csv');
  const [picked, setPicked] = useState<ReadonlySet<OrderExportColumn>>(
    () => new Set(ALL_EXPORT_COLUMNS),
  );
  const columns = ALL_EXPORT_COLUMNS.filter((column) => picked.has(column));
  const href = `/api/v1${
    toHttpRequest(EXPORT_FORMATS[format].endpoint, {
      query: {
        ...filters,
        ...(columns.length < ALL_EXPORT_COLUMNS.length && { columns: columns.join(',') }),
      },
    }).url
  }`;
  const toggle = (column: OrderExportColumn) =>
    setPicked((before) => {
      const next = new Set(before);
      if (next.has(column)) next.delete(column);
      else next.add(column);
      return next;
    });

  return (
    <>
      <Button className="h-8 px-2.5 text-xs" onClick={() => setOpen(true)}>
        <Download aria-hidden />
        Download
      </Button>
      <Dialog
        title="Download orders"
        description="Uses the filters on this page. Phone numbers, emails and street addresses are never included."
        open={open}
        onClose={() => setOpen(false)}
      >
        <SelectField
          label="Format"
          options={FORMAT_OPTIONS}
          value={format}
          onChange={(event) => setFormat(event.target.value as ExportFormat)}
        />
        <fieldset className="grid grid-cols-2 gap-x-4 gap-y-2">
          <legend className="mb-2 font-medium">Columns</legend>
          {ALL_EXPORT_COLUMNS.map((column) => (
            <CheckField
              key={column}
              label={ORDER_EXPORT_COLUMNS[column]}
              checked={picked.has(column)}
              onChange={() => toggle(column)}
            />
          ))}
        </fieldset>
        <div className="flex justify-between gap-2">
          <Button
            onClick={() =>
              setPicked(
                picked.size === ALL_EXPORT_COLUMNS.length ? new Set() : new Set(ALL_EXPORT_COLUMNS),
              )
            }
          >
            {picked.size === ALL_EXPORT_COLUMNS.length ? 'Clear all' : 'Pick all'}
          </Button>
          {columns.length > 0 ? (
            <Button asChild variant="primary">
              <a href={href} onClick={() => setOpen(false)}>
                Download {columns.length} column{columns.length === 1 ? '' : 's'}
              </a>
            </Button>
          ) : (
            <Button variant="primary" disabled>
              Pick a column
            </Button>
          )}
        </div>
      </Dialog>
    </>
  );
}

type BulkKind = 'status' | 'installDate' | 'assign';
const BULK_LIMIT = 200;
type BulkResult = ResponseOf<typeof api.orders.bulk>;

/** Applies one change to the selected orders and reports how each one went. */
export function BulkOrdersDialog({
  orders,
  open,
  onClose,
  onDone,
}: {
  orders: readonly { id: string; customer: { name: string } }[];
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { can } = useSession();
  const kinds: Option[] = [
    ...(can('orders.transition') ? [['status', 'Change status'] as const] : []),
    ...(can('orders.edit') ? [['installDate', 'Set install date'] as const] : []),
    ...(can('orders.assign') ? [['assign', 'Assign to'] as const] : []),
  ];
  const [kind, setKind] = useState<BulkKind>((kinds[0]?.[0] as BulkKind | undefined) ?? 'status');
  const statuses = useOrderStatuses();
  const people = useAssignableOptions(can('orders.assign'));
  const [result, setResult] = useState<BulkResult | null>(null);
  // After a partial failure, Apply retries only the orders that failed.
  const failedIds = result?.results.filter((row) => !row.ok).map((row) => row.orderId);
  const targetIds = failedIds && failedIds.length > 0 ? failedIds : orders.map(({ id }) => id);
  const tooMany = targetIds.length > BULK_LIMIT;
  const apply = useAction(api.orders.bulk, ['orders', 'customers', 'reports'], (outcome) => {
    setResult(outcome);
    if (outcome.succeeded > 0) toast.success(`Changed ${formatNumber(outcome.succeeded)} orders`);
    if (outcome.failed === 0) onDone();
  });
  const names = new Map(orders.map((order) => [order.id, order.customer.name || 'No name']));
  const close = () => {
    if (apply.isPending) return;
    setResult(null);
    apply.reset();
    onClose();
  };

  return (
    <Dialog
      title={`Change ${formatNumber(orders.length)} selected order${orders.length === 1 ? '' : 's'}`}
      description="Each order is changed on its own, with the same checks as changing it alone. An order that cannot be changed is listed below and left as it is."
      open={open}
      onClose={close}
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const value = (name: string) => String(form.get(name) ?? '').trim();
          const change =
            kind === 'status'
              ? {
                  kind,
                  toStatusId: value('toStatusId'),
                  ...(value('installDate') && { installDate: value('installDate') }),
                  ...(value('reason') && { reason: value('reason') }),
                }
              : kind === 'installDate'
                ? { kind, installDate: value('installDate') || null }
                : { kind, assignedEmployeeId: value('assignedEmployeeId') || null };
          if (tooMany) return;
          apply.mutate({ request: { body: { orderIds: targetIds, change } } });
        }}
      >
        <SelectField
          label="Change"
          options={kinds}
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as BulkKind);
            setResult(null);
          }}
        />
        {kind === 'status' && (
          <>
            <SelectField
              label="New status"
              name="toStatusId"
              required
              empty="Pick a status"
              options={statuses.items
                .filter((status) => status.active)
                .map((status) => [status.id, status.name] as const)}
            />
            <TextField
              label="Install date"
              name="installDate"
              type="date"
              hint="Needed when an order moves to scheduled or installed without one."
            />
            <TextArea label="Reason" name="reason" hint="Needed for a cancellation." />
          </>
        )}
        {kind === 'installDate' && (
          <TextField
            label="Install date"
            name="installDate"
            type="date"
            hint="Leave it empty to clear the date."
          />
        )}
        {kind === 'assign' && (
          <SelectField
            label="Assign to"
            name="assignedEmployeeId"
            empty="No one"
            options={people}
          />
        )}
        <ErrorNotice error={apply.error} />
        {result && result.failed > 0 && (
          <Notice tone="warning">
            <p className="font-medium">{formatNumber(result.failed)} not changed</p>
            <ul className="grid max-h-40 gap-1 overflow-y-auto">
              {result.results
                .filter((row) => !row.ok)
                .map((row) => (
                  <li key={row.orderId}>
                    <span className="font-medium">{names.get(row.orderId) ?? row.orderId}</span>:{' '}
                    {row.message ?? row.code}
                  </li>
                ))}
            </ul>
          </Notice>
        )}
        {tooMany && (
          <Notice>
            At most {formatNumber(BULK_LIMIT)} orders can change at once. Select fewer orders.
          </Notice>
        )}
        <Button type="submit" variant="primary" pending={apply.isPending} disabled={tooMany}>
          {failedIds && failedIds.length > 0 ? 'Retry' : 'Apply to'}{' '}
          {formatNumber(targetIds.length)} order{targetIds.length === 1 ? '' : 's'}
        </Button>
      </form>
    </Dialog>
  );
}
