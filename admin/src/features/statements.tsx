'use client';

import { api, DEFAULT_PROVIDER, type ResponseOf } from '@crm/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { FileUp } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { DataTable } from '@/components/data-table';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Tag, type Tone } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/field';
import { uploadFile, useApi, usePaginatedApi } from '@/lib/api';
import { formatNumber, formatTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';
import { formatMonth } from './agent-pay-parts';

export type Statement = ResponseOf<typeof api.reconciliation.list>['items'][number];

export const STATEMENT_STATUS: Readonly<Record<Statement['status'], [label: string, tone: Tone]>> =
  {
    mapping: ['Columns to choose', 'warning'],
    previewed: ['Ready to apply', 'warning'],
    applied: ['Applied', 'good'],
  };

export const STATEMENTS_TAG = api.reconciliation.list.tag;

const columns: ColumnDef<Statement>[] = [
  {
    id: 'file',
    header: 'File',
    accessorKey: 'fileName',
    meta: { hideable: false, filterVariant: 'text' },
    cell: ({ row }) => (
      <Link
        href={`/commission/statements/${row.original.id}`}
        className="font-semibold text-primary hover:underline"
      >
        {row.original.purgedAt ? 'Removed by retention' : row.original.fileName}
      </Link>
    ),
  },
  {
    id: 'month',
    header: 'Month',
    accessorFn: (item) => formatMonth(item.month),
    meta: { filterVariant: 'text' },
  },
  { id: 'sender', header: 'From', accessorKey: 'sender', meta: { filterVariant: 'text' } },
  { id: 'provider', header: 'For', accessorKey: 'provider', meta: { filterVariant: 'text' } },
  {
    id: 'status',
    header: 'State',
    accessorFn: (item) => STATEMENT_STATUS[item.status][0],
    meta: {
      filterVariant: 'multiSelect',
      filterOptions: Object.values(STATEMENT_STATUS).map(([label]) => [label, label] as const),
    },
    cell: ({ row }) => {
      const [label, tone] = STATEMENT_STATUS[row.original.status];
      return <Tag tone={tone}>{label}</Tag>;
    },
  },
  {
    id: 'rows',
    header: 'Rows',
    accessorFn: (item) => item.counts.rows,
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ getValue }) => formatNumber(getValue<number>()),
  },
  {
    id: 'unmatched',
    header: 'Without an order',
    accessorFn: (item) => item.counts.red,
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) =>
      row.original.status === 'mapping' ? '—' : formatNumber(row.original.counts.red),
  },
  {
    id: 'at',
    header: 'Uploaded',
    accessorKey: 'createdAt',
    meta: { filterVariant: 'dateRange' },
    cell: ({ row }) => formatTime(row.original.createdAt),
  },
];

const URL_KEYS = ['limit'] as const;
const VALID_LIMITS = new Set([25, 50, 100, 200]);

export function StatementsPage() {
  const router = useRouter();
  const [isUploading, setUploading] = useState(false);
  const { values, set } = useFilters(URL_KEYS);
  const parsedLimit = Number(values.limit);
  const limit = VALID_LIMITS.has(parsedLimit) ? parsedLimit : 50;
  const paged = usePaginatedApi(
    api.reconciliation.list,
    { query: { limit } },
    { filterKey: String(limit) },
  );
  return (
    <ViewportPage>
      {isUploading && <UploadDialog onClose={() => setUploading(false)} />}
      <Panel flush fillHeight>
        <DataTable
          title="Commission statements"
          titleAs="h1"
          subtitle="Upload the provider's monthly statement to see which sales it paid, clawed back or left out. Orders change only when you apply it."
          label="Commission statements"
          gridId="statements"
          fillHeight
          query={paged.query}
          columns={columns}
          pages={paged.pages}
          infinite={paged.infinite}
          paginationMode={paged.paginationMode}
          onPaginationModeChange={paged.setPaginationMode}
          scrollResetKey={paged.scrollResetKey}
          onRowClick={(item) => router.push(`/commission/statements/${item.id}`)}
          toolbarExtra={
            <Button
              variant="primary"
              className="h-8 px-2.5 text-xs"
              onClick={() => setUploading(true)}
            >
              <FileUp aria-hidden />
              Upload statement
            </Button>
          }
          pageSize={{ value: limit, onChange: (next) => set({ limit: String(next) }) }}
          empty={
            <Empty
              illustration="upload"
              title="No statements yet"
              description="Upload the provider's Excel or CSV statement for a month to start."
            />
          }
        />
      </Panel>
    </ViewportPage>
  );
}

function UploadDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const queries = useQueryClient();
  const { today } = useSession();
  const providers = useApi(api.reconciliation.providers, {});
  const upload = useMutation({
    mutationFn: ({
      file,
      ...query
    }: {
      file: File;
      month: string;
      sender: string;
      provider: string;
    }) => uploadFile(api.reconciliation.upload, file, { query }),
    onSuccess: (item) => {
      router.push(`/commission/statements/${item.id}`);
      return queries.invalidateQueries({ queryKey: [STATEMENTS_TAG] });
    },
  });
  return (
    <Dialog
      title="Upload commission statement"
      description="An Excel workbook (its first sheet) or a CSV file, up to 10 MB. You choose the columns next; nothing changes until you apply it."
      open
      onClose={onClose}
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const file = form.get('file');
          if (file instanceof File && file.size > 0) {
            upload.mutate({
              file,
              month: String(form.get('month') ?? ''),
              sender: String(form.get('sender') ?? ''),
              provider: String(form.get('provider') ?? DEFAULT_PROVIDER),
            });
          }
        }}
      >
        <TextField
          label="File"
          name="file"
          type="file"
          accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          required
        />
        <TextField
          label="Commission month"
          name="month"
          type="month"
          pattern="\d{4}-\d{2}"
          placeholder="YYYY-MM"
          defaultValue={today.slice(0, 7)}
          required
          hint="The month the statement pays. Orders installed in it and missing from the file are listed as missing."
        />
        <TextField
          label="Sent by"
          name="sender"
          defaultValue="Inspire"
          maxLength={100}
          required
          hint="The columns you choose are remembered for the next file from the same sender."
        />
        <SelectField
          label="Pays for"
          name="provider"
          defaultValue={DEFAULT_PROVIDER}
          options={(providers.data?.items ?? [DEFAULT_PROVIDER]).map(
            (name) => [name, name] as const,
          )}
          hint="Only this provider's orders are matched and listed as missing."
        />
        <ErrorNotice error={providers.error} onRetry={() => void providers.refetch()} />
        <ErrorNotice error={upload.error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" pending={upload.isPending}>
            Upload
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
