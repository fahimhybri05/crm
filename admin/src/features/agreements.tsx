'use client';

import { AGREEMENT_ITEM_STATUSES, api, type ResponseOf } from '@crm/contracts';
import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { CircleCheck, CircleX, FileUp, LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Tag, type Tone } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { callApi, uploadFile, useApi, usePaginatedApi } from '@/lib/api';
import { formatDate, formatNumber, formatTime, plural } from '@/lib/format';
import { useReferenceOptions } from '@/lib/reference';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';

export type AgreementItem = ResponseOf<typeof api.agreements.get>;
type Row = ResponseOf<typeof api.agreements.list>['items'][number];
type Status = AgreementItem['status'];

export const AGREEMENT_STATUS: Readonly<Record<Status, [label: string, tone: Tone]>> = {
  processing: ['Reading', 'neutral'],
  extracted: ['Ready to confirm', 'good'],
  needs_review: ['Needs review', 'warning'],
  duplicate: ['Possible duplicate', 'critical'],
  failed: ['Could not read', 'critical'],
  confirmed: ['Order created', 'good'],
  skipped: ['Skipped', 'neutral'],
};

const TEMPLATES: Readonly<Record<string, string>> = {
  rogers_cis: 'Rogers summary',
  oasys_confirmation: 'OASYS confirmation',
  unknown: 'Unknown layout',
};

/** Statuses that wait for a person, shown first. */
const QUEUE: readonly Status[] = ['needs_review', 'duplicate', 'extracted', 'failed'];

const columns: ColumnDef<Row>[] = [
  {
    id: 'file',
    header: 'File',
    accessorKey: 'fileName',
    meta: { hideable: false, filterVariant: 'text' },
    cell: ({ row }) => (
      <Link
        href={`/agreements/${row.original.id}`}
        className="font-semibold text-primary hover:underline"
      >
        {row.original.fileName}
      </Link>
    ),
  },
  {
    id: 'status',
    header: 'State',
    accessorFn: (item) => AGREEMENT_STATUS[item.status][0],
    cell: ({ row }) => {
      const [label, tone] = AGREEMENT_STATUS[row.original.status];
      return <Tag tone={tone}>{label}</Tag>;
    },
  },
  {
    id: 'customer',
    header: 'Customer',
    accessorFn: (item) => item.customerName ?? '',
    cell: ({ row }) => row.original.customerName ?? <span className="text-muted">Not read</span>,
  },
  {
    id: 'identifier',
    header: 'Account or order',
    accessorFn: (item) => item.identifier ?? '',
    cell: ({ row }) => <span className="tabular-nums">{row.original.identifier ?? ''}</span>,
  },
  {
    id: 'sale',
    header: 'Sale date',
    accessorFn: (item) => item.saleDate ?? '',
    cell: ({ row }) => (row.original.saleDate ? formatDate(row.original.saleDate) : ''),
  },
  {
    id: 'layout',
    header: 'Layout',
    accessorFn: (item) => (item.template ? (TEMPLATES[item.template] ?? item.template) : ''),
  },
  {
    id: 'by',
    header: 'Uploaded by',
    accessorFn: (item) => item.uploadedBy.name,
  },
  {
    id: 'at',
    header: 'Uploaded',
    accessorKey: 'uploadedAt',
    cell: ({ row }) => formatTime(row.original.uploadedAt),
  },
];

const URL_KEYS = ['status', 'limit'] as const;
const VALID_LIMITS = new Set([25, 50, 100, 200]);
const isStatus = (value: string | undefined): value is Status =>
  (AGREEMENT_ITEM_STATUSES as readonly string[]).includes(value ?? '');

export function AgreementsPage() {
  const router = useRouter();
  const { values, set } = useFilters(URL_KEYS);
  const status = isStatus(values.status) ? values.status : undefined;
  const parsedLimit = Number(values.limit);
  const limit = VALID_LIMITS.has(parsedLimit) ? parsedLimit : 50;
  const counts = useApi(api.agreements.counts, {}, { refetchInterval: 5000 });
  const paged = usePaginatedApi(
    api.agreements.list,
    { query: { limit, ...(status && { status }) } },
    { filterKey: `${status ?? ''}-${limit}` },
  );
  const waiting = counts.data?.processing ?? 0;
  // Rows change state as the worker reads them; refresh the list each time the count moves.
  const queries = useQueryClient();
  useEffect(() => {
    void queries.invalidateQueries({ queryKey: ['agreements', api.agreements.list.path] });
  }, [waiting, queries]);
  const segment = (value: Status) => {
    const count = counts.data?.[value];
    return {
      value,
      label: `${AGREEMENT_STATUS[value][0]}${count ? ` (${formatNumber(count)})` : ''}`,
    };
  };
  return (
    <ViewportPage>
      <Panel flush fillHeight>
        <DataTable
          title="Agreements"
          titleAs="h1"
          subtitle={
            waiting > 0
              ? `Reading ${plural(waiting, 'file')}. The list updates by itself.`
              : 'Upload signed agreements, check what was read, and create the orders.'
          }
          label="Uploaded agreements"
          gridId="agreements"
          fillHeight
          query={paged.query}
          columns={columns}
          pages={paged.pages}
          infinite={paged.infinite}
          paginationMode={paged.paginationMode}
          onPaginationModeChange={paged.setPaginationMode}
          scrollResetKey={paged.scrollResetKey}
          onRowClick={(item) => router.push(`/agreements/${item.id}`)}
          segments={{
            label: 'State',
            value: status ?? '',
            items: [
              { value: '', label: 'All' },
              ...QUEUE.map(segment),
              segment('processing'),
              segment('confirmed'),
              segment('skipped'),
            ],
            onChange: (next) => set({ status: next || undefined }),
          }}
          toolbarExtra={<UploadAgreements />}
          pageSize={{ value: limit, onChange: (next) => set({ limit: String(next) }) }}
          empty={
            <Empty
              illustration="upload"
              title={status ? 'Nothing in this state' : 'No agreements yet'}
              description="Upload the signed agreement PDFs of a day's sales."
            />
          }
        />
      </Panel>
    </ViewportPage>
  );
}

type FileState = { name: string } & (
  { state: 'waiting' | 'sending' } | { state: 'sent' } | { state: 'failed'; message: string }
);

/** Creates a batch with the shared details, then sends the PDFs one request at a time. */
function UploadAgreements() {
  const queries = useQueryClient();
  const { orderScope } = useSession();
  const { agents, sources } = useReferenceOptions({ activeOnly: true });
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<FileState[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const sellsAsOwnAgent = orderScope === 'own';
  const done =
    files.length > 0 && files.every((file) => file.state !== 'waiting' && file.state !== 'sending');

  const close = () => {
    if (busy) return;
    setOpen(false);
    setFiles([]);
    setError(null);
  };

  const send = async (form: FormData) => {
    const chosen = form
      .getAll('files')
      .filter((value): value is File => value instanceof File && value.size > 0);
    if (chosen.length === 0) {
      setError(new Error('Choose at least one PDF.'));
      return;
    }
    const read = (name: string) => String(form.get(name) ?? '').trim() || undefined;
    setError(null);
    setBusy(true);
    setFiles(chosen.map((file) => ({ name: file.name, state: 'waiting' })));
    const update = (index: number, next: FileState) =>
      setFiles((current) => current.map((file, at) => (at === index ? next : file)));
    try {
      const batch = await callApi(api.agreements.createBatch, {
        body: {
          agentId: read('agentId') ?? null,
          sourceId: read('sourceId') ?? null,
          saleDate: read('saleDate') ?? null,
        },
      });
      let sent = 0;
      for (const [index, file] of chosen.entries()) {
        update(index, { name: file.name, state: 'sending' });
        try {
          await uploadFile(api.agreements.upload, file, { params: { id: batch.id } });
          update(index, { name: file.name, state: 'sent' });
          sent += 1;
        } catch (failure) {
          const message = failure instanceof Error ? failure.message : 'The upload failed.';
          update(index, { name: file.name, state: 'failed', message });
        }
      }
      if (sent > 0) toast.success(`Uploaded ${plural(sent, 'agreement')}`);
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error('The upload could not start.'));
      setFiles([]);
    } finally {
      setBusy(false);
      await queries.invalidateQueries({ queryKey: ['agreements'] });
    }
  };

  return (
    <>
      <Button variant="primary" className="h-8 px-2.5 text-xs" onClick={() => setOpen(true)}>
        <FileUp aria-hidden />
        Upload agreements
      </Button>
      <Dialog
        title="Upload agreements"
        description="The details below are filled in on every order of this upload. You can change them on each one."
        open={open}
        onClose={close}
      >
        {files.length > 0 ? (
          <div className="grid gap-4">
            <ul className="grid max-h-80 gap-1.5 overflow-y-auto" aria-live="polite">
              {files.map((file, index) => (
                <li key={`${file.name}-${index}`} className="flex items-start gap-2 text-sm">
                  {file.state === 'sent' ? (
                    <CircleCheck
                      className="mt-0.5 size-4 shrink-0 text-good"
                      aria-label="Uploaded"
                    />
                  ) : file.state === 'failed' ? (
                    <CircleX className="mt-0.5 size-4 shrink-0 text-critical" aria-label="Failed" />
                  ) : (
                    <LoaderCircle
                      className={`mt-0.5 size-4 shrink-0 text-muted ${file.state === 'sending' ? 'animate-spin' : ''}`}
                      aria-label={file.state === 'sending' ? 'Uploading' : 'Waiting'}
                    />
                  )}
                  <span className="min-w-0">
                    <span className="block truncate">{file.name}</span>
                    {file.state === 'failed' && (
                      <span className="block text-critical">{file.message}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <Button variant="primary" disabled={!done} onClick={close}>
              {done ? 'Done' : 'Uploading…'}
            </Button>
          </div>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void send(new FormData(event.currentTarget));
            }}
          >
            <label className="grid gap-1">
              <span className="font-medium">Agreement PDFs</span>
              <input
                name="files"
                type="file"
                accept="application/pdf,.pdf"
                multiple
                className="text-sm file:mr-3 file:rounded-lg file:border file:bg-surface file:px-3 file:py-1.5 file:text-sm"
              />
            </label>
            {!sellsAsOwnAgent && (
              <SelectField
                key={`agents-${agents.length}`}
                name="agentId"
                label="Agent"
                empty="Choose on each order"
                options={agents}
              />
            )}
            <SelectField
              key={`sources-${sources.length}`}
              name="sourceId"
              label="Source"
              empty="Choose on each order"
              options={sources}
            />
            <TextField
              name="saleDate"
              type="date"
              label="Sale date"
              hint="Leave empty to use the date printed on each agreement."
            />
            <ErrorNotice error={error} />
            <Button type="submit" variant="primary" pending={busy}>
              Upload
            </Button>
          </form>
        )}
      </Dialog>
    </>
  );
}
