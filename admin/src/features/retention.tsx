'use client';

import { api, type ResponseOf } from '@crm/contracts';
import {
  purgeConfirmMatches,
  RETENTION_KINDS,
  type PurgeRequestKind,
  type RetentionKind,
} from '@crm/domain';
import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { DataTable } from '@/components/data-table';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Loading, Notice } from '@/components/ui/feedback';
import { TextArea, TextField } from '@/components/ui/field';
import { ApiProblem, useAction, useApi, usePaginatedApi } from '@/lib/api';
import { formatDate, formatTime } from '@/lib/format';
import { formLevelError, requiredText, showServerIssues, useDialogForm } from '@/lib/forms';
import { useFilters } from '@/lib/use-filters';

type Summary = ResponseOf<typeof api.retention.summary>;
type DueItem = ResponseOf<typeof api.retention.due>['items'][number];

/** Everything a purge can change: its own lists, and the records it blanks. */
const REFRESH = [
  api.retention.summary.tag,
  api.customers.get.tag,
  api.leads.get.tag,
  api.applicants.get.tag,
  api.orders.get.tag,
];

const KINDS: Readonly<
  Record<RetentionKind, { name: string; one: string; rule: (months: number) => string }>
> = {
  customers: {
    name: 'Customers',
    one: 'customer',
    rule: (m) => `${span(m)} after their last order ended, with commission settled`,
  },
  leads: {
    name: 'Leads',
    one: 'lead',
    rule: (m) => `${span(m)} after the last change, if never converted`,
  },
  applicants: {
    name: 'Agent applications',
    one: 'application',
    rule: (m) => `${span(m)} after the last change, unless accepted`,
  },
  agreements: {
    name: 'Uploaded files',
    one: 'file',
    rule: (m) =>
      `${span(m)} after upload, or once an upload is left unconfirmed past its review period`,
  },
  imports: { name: 'Imported order files', one: 'import', rule: (m) => `${span(m)} after import` },
  statements: {
    name: 'Commission statements',
    one: 'statement',
    rule: (m) => `${span(m)} after upload; amounts and matches stay`,
  },
};

/** Kinds listed by their file rather than a person's name. */
const FILE_KINDS: ReadonlySet<RetentionKind> = new Set(['agreements', 'imports', 'statements']);

function span(months: number): string {
  if (months % 12 === 0) return months === 12 ? '1 year' : `${months / 12} years`;
  return months === 1 ? '1 month' : `${months} months`;
}

const countOf = (count: number, kind: RetentionKind) =>
  `${count} ${count === 1 ? KINDS[kind].one : `${KINDS[kind].one}s`}`;

export function RetentionPage() {
  const summary = useApi(api.retention.summary);
  const { values, set } = useFilters(['kind'] as const);
  const parsedKind = z.enum(RETENTION_KINDS).safeParse(values.kind);
  const kind = parsedKind.success ? parsedKind.data : null;
  const [purging, setPurging] = useState<RetentionKind | null>(null);

  return (
    <Page
      title="Data retention"
      about="Personal data the business no longer needs, by kind. A purge blanks names, contact details, addresses, notes and files, and keeps every order and amount. It cannot be undone except from a backup."
      actions={
        <Link
          href="/rules"
          className="text-sm font-medium text-primary underline-offset-2 hover:underline"
        >
          Change the periods
        </Link>
      }
    >
      {summary.error ? (
        <ErrorNotice error={summary.error} onRetry={() => void summary.refetch()} />
      ) : !summary.data ? (
        <Loading />
      ) : (
        <>
          {!summary.data.enabled && (
            <Notice tone="warning">
              The scheduled purge is switched off. You can review what is due; to purge it, switch
              it on under Business rules. Purging one person on request works either way, from their
              customer, lead or application page.
            </Notice>
          )}
          <DueTable
            summary={summary.data}
            selected={kind}
            onReview={(next) => set({ kind: next === kind ? '' : next })}
            onPurge={setPurging}
          />
          <p className="text-sm text-muted">
            The order status page’s lookup log holds only scrambled values and is cleared after{' '}
            {summary.data.lookupLogDays} days without asking.
          </p>
          {kind && <DueList kind={kind} />}
          {purging && (
            <PurgeDialog
              kind={purging}
              count={summary.data.due[purging]}
              onClose={() => setPurging(null)}
            />
          )}
        </>
      )}
    </Page>
  );
}

function DueTable({
  summary,
  selected,
  onReview,
  onPurge,
}: {
  summary: Summary;
  selected: RetentionKind | null;
  onReview: (kind: RetentionKind) => void;
  onPurge: (kind: RetentionKind) => void;
}) {
  return (
    <Panel flush>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Records due for purging, by kind</caption>
          <thead className="text-left text-muted">
            <tr className="border-b">
              <th scope="col" className="px-5 py-3 font-medium">
                Kind
              </th>
              <th scope="col" className="px-3 py-3 font-medium">
                Last change before
              </th>
              <th scope="col" className="px-3 py-3 text-right font-medium">
                Due
              </th>
              <th scope="col" className="px-5 py-3">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {RETENTION_KINDS.map((kind) => {
              const due = summary.due[kind];
              return (
                <tr key={kind} className="border-b last:border-0" aria-selected={selected === kind}>
                  <th scope="row" className="px-5 py-3 text-left font-normal">
                    <span className="font-semibold">{KINDS[kind].name}</span>
                    <span className="block text-muted">
                      {KINDS[kind].rule(summary.months[kind])}
                    </span>
                  </th>
                  <td className="px-3 py-3 whitespace-nowrap">
                    {formatDate(summary.cutoffs[kind])}
                  </td>
                  <td className="px-3 py-3 text-right text-base font-semibold tabular-nums">
                    {due}
                  </td>
                  <td className="px-5 py-3">
                    <span className="flex justify-end gap-2">
                      <Button
                        variant="quiet"
                        className="h-8 px-3 text-xs"
                        disabled={due === 0}
                        aria-pressed={selected === kind}
                        onClick={() => onReview(kind)}
                      >
                        {selected === kind ? 'Hide list' : 'Review'}
                      </Button>
                      <Button
                        variant="danger"
                        className="h-8 px-3 text-xs"
                        disabled={due === 0 || !summary.enabled}
                        onClick={() => onPurge(kind)}
                      >
                        Purge…
                      </Button>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function DueList({ kind }: { kind: RetentionKind }) {
  const query = { kind, limit: 50 };
  const paged = usePaginatedApi(api.retention.due, { query }, { filterKey: kind });
  const columns = useMemo<ColumnDef<DueItem>[]>(
    () => [
      {
        id: 'label',
        header: FILE_KINDS.has(kind) ? 'File' : 'Name',
        accessorKey: 'label',
        meta: { hideable: false },
        cell: ({ row }) => <span className="font-medium">{row.original.label || '—'}</span>,
      },
      {
        id: 'lastChangeAt',
        header: FILE_KINDS.has(kind) ? 'Uploaded' : 'Last change',
        accessorKey: 'lastChangeAt',
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatTime(row.original.lastChangeAt)}</span>
        ),
      },
    ],
    [kind],
  );
  return (
    <Panel flush>
      <DataTable
        title={`${KINDS[kind].name} due`}
        subtitle="Oldest change first. These are the records the next purge of this kind takes."
        label={`${KINDS[kind].name} due for purging`}
        gridId={`retention-${kind}`}
        enableQuickFilter={false}
        enableColumnFilters={false}
        query={paged.query}
        columns={columns}
        pages={paged.pages}
        infinite={paged.infinite}
        paginationMode={paged.paginationMode}
        onPaginationModeChange={paged.setPaginationMode}
        scrollResetKey={paged.scrollResetKey}
        getRowId={(item) => item.id}
        empty={
          <Empty title="Nothing due" description="No record of this kind is past its period." />
        }
      />
    </Panel>
  );
}

/** Confirms a scheduled purge by typing the number of records it takes. */
function PurgeDialog({
  kind,
  count,
  onClose,
}: {
  kind: RetentionKind;
  count: number;
  onClose: () => void;
}) {
  const schema = useMemo(
    () =>
      z.object({
        count: z
          .string()
          .trim()
          .refine((typed) => typed === String(count), `Type ${count} to confirm.`)
          .transform(() => count),
      }),
    [count],
  );
  const { register, handleSubmit, control, reset, formState } = useDialogForm(schema, {
    count: '',
  });
  const matches = useWatch({ control, name: 'count' }).trim() === String(count);
  const queries = useQueryClient();
  const purge = useAction(api.retention.purge, REFRESH, ({ purged }) => {
    toast.success(`Purged the personal data of ${countOf(purged, kind)}`);
    onClose();
  });
  const submit = handleSubmit((body) =>
    purge.mutate(
      { request: { body: { kind, count: body.count } } },
      {
        // The number due moved on: show the new one, to be confirmed again.
        onError: (error) => {
          if (error instanceof ApiProblem && error.problem.code === 'purge_count_changed') {
            reset({ count: '' });
            void queries.invalidateQueries({ queryKey: [api.retention.summary.tag] });
          }
        },
      },
    ),
  );
  return (
    <Dialog
      title={`Purge the personal data of ${countOf(count, kind)}?`}
      description="Names, contact details, addresses, notes, extracted text and stored files of these records are removed for good. Orders, amounts, commission and the audit log stay. This cannot be undone except by restoring a backup."
      open
      onClose={onClose}
    >
      <form className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
        <TextField
          label={`Type ${count} to confirm`}
          inputMode="numeric"
          autoComplete="off"
          error={formState.errors.count?.message}
          {...register('count')}
        />
        <ErrorNotice error={purge.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Keep them
          </Button>
          <Button type="submit" variant="danger" disabled={!matches} pending={purge.isPending}>
            Purge {countOf(count, kind)}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const REQUEST_LABELS: Readonly<Record<PurgeRequestKind, string>> = {
  customer: 'customer',
  lead: 'lead',
  applicant: 'application',
};

const REQUEST_FIELDS = { reason: 'reason', confirmName: 'confirmName' } as const;

/** A privacy request: removes one person's data at once, after the name is typed back. */
export function PurgeRequestDialog({
  kind,
  id,
  name,
  onClose,
}: {
  kind: PurgeRequestKind;
  id: string;
  name: string;
  onClose: () => void;
}) {
  const schema = useMemo(
    () =>
      z.object({
        reason: requiredText(500, 'Say when and how the person asked.'),
        confirmName: z
          .string()
          .refine((typed) => purgeConfirmMatches(typed, name), `Type ${name} to confirm.`),
      }),
    [name],
  );
  const { register, handleSubmit, setError, control, formState } = useDialogForm(schema, {
    reason: '',
    confirmName: '',
  });
  const { errors } = formState;
  const matches = purgeConfirmMatches(useWatch({ control, name: 'confirmName' }), name);
  const purge = useAction(api.retention.request, REFRESH, () => {
    toast.success(`Removed the personal data of ${name}`);
    onClose();
  });
  const submit = handleSubmit((values) =>
    purge.mutate(
      { request: { body: { ...values, kind, id } } },
      { onError: (error) => showServerIssues(error, setError, REQUEST_FIELDS) },
    ),
  );
  return (
    <Dialog
      title={`Purge the personal data of ${name}?`}
      description={`For a privacy request. The ${REQUEST_LABELS[kind]}'s name, contact details, address, notes and files are removed for good${kind === 'customer' ? ', with the leads converted into its orders' : ''}. Orders and amounts stay. This cannot be undone except by restoring a backup.`}
      open
      onClose={onClose}
    >
      <form className="grid gap-4" noValidate onSubmit={(event) => void submit(event)}>
        <TextArea
          label="Reason"
          maxLength={500}
          hint="Such as when and how the person asked. It is kept in the audit log."
          error={errors.reason?.message}
          {...register('reason')}
        />
        <TextField
          label={`Type ${name} to confirm`}
          autoComplete="off"
          error={errors.confirmName?.message}
          {...register('confirmName')}
        />
        <ErrorNotice error={formLevelError(purge.error, REQUEST_FIELDS)} />
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Keep it
          </Button>
          <Button type="submit" variant="danger" disabled={!matches} pending={purge.isPending}>
            Purge personal data
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
