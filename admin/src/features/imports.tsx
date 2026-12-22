'use client';

import { api, type ResponseOf } from '@crm/contracts';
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
import { TextField } from '@/components/ui/field';
import { uploadFile, usePaginatedApi } from '@/lib/api';
import { formatNumber, formatTime } from '@/lib/format';
import { useFilters } from '@/lib/use-filters';
import { formatMonth } from './agent-pay-parts';

export type ImportItem = ResponseOf<typeof api.imports.get>;

export const IMPORT_STATUS: Readonly<Record<ImportItem['status'], [label: string, tone: Tone]>> = {
  uploaded: ['Checking', 'neutral'],
  parsed: ['Columns need your help', 'warning'],
  previewed: ['Ready to save', 'warning'],
  committing: ['Saving', 'neutral'],
  committed: ['Saved', 'good'],
  failed: ['Failed', 'critical'],
  rolled_back: ['Undone', 'neutral'],
};

const columns: ColumnDef<ImportItem>[] = [
  {
    id: 'file',
    header: 'File',
    accessorKey: 'fileName',
    meta: { hideable: false, filterVariant: 'text' },
    cell: ({ row }) => (
      <Link
        href={`/imports/${row.original.id}`}
        className="font-semibold text-primary hover:underline"
      >
        {row.original.fileName}
      </Link>
    ),
  },
  {
    id: 'status',
    header: 'State',
    accessorFn: (item) => IMPORT_STATUS[item.status][0],
    meta: {
      filterVariant: 'multiSelect',
      filterOptions: Object.values(IMPORT_STATUS).map(([label]) => [label, label] as const),
    },
    cell: ({ row }) => {
      const [label, tone] = IMPORT_STATUS[row.original.status];
      return <Tag tone={tone}>{label}</Tag>;
    },
  },
  {
    id: 'month',
    header: 'Month',
    accessorFn: (item) => (item.saleMonth ? formatMonth(item.saleMonth) : ''),
    meta: { filterVariant: 'text' },
    cell: ({ row }) => (row.original.saleMonth ? formatMonth(row.original.saleMonth) : '—'),
  },
  {
    id: 'rows',
    header: 'Rows',
    accessorKey: 'rowCount',
    meta: { numeric: true, filterVariant: 'number' },
    cell: ({ row }) => formatNumber(row.original.rowCount),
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

export function ImportsPage() {
  const router = useRouter();
  const [isUploading, setUploading] = useState(false);
  const { values, set } = useFilters(URL_KEYS);
  const parsedLimit = Number(values.limit);
  const limit = VALID_LIMITS.has(parsedLimit) ? parsedLimit : 50;
  const filterKey = String(limit);
  const paged = usePaginatedApi(api.imports.list, { query: { limit } }, { filterKey });
  return (
    <ViewportPage>
      {isUploading && <UploadDialog onClose={() => setUploading(false)} />}
      <Panel flush fillHeight>
        <DataTable
          title="Imports"
          titleAs="h1"
          subtitle="Upload a monthly orders CSV, such as a Notion export. Skip the copy whose name ends in _all."
          label="Imports"
          gridId="imports"
          fillHeight
          query={paged.query}
          columns={columns}
          pages={paged.pages}
          infinite={paged.infinite}
          paginationMode={paged.paginationMode}
          onPaginationModeChange={paged.setPaginationMode}
          scrollResetKey={paged.scrollResetKey}
          onRowClick={(item) => router.push(`/imports/${item.id}`)}
          toolbarExtra={
            <Button
              variant="primary"
              className="h-8 px-2.5 text-xs"
              onClick={() => setUploading(true)}
            >
              <FileUp aria-hidden />
              Upload CSV
            </Button>
          }
          pageSize={{
            value: limit,
            onChange: (nextLimit) => set({ limit: String(nextLimit) }),
          }}
          empty={
            <Empty
              illustration="upload"
              title="No imports yet"
              description="Upload a monthly CSV file to start."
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
  const upload = useMutation({
    mutationFn: ({ file, saleMonth }: { file: File; saleMonth: string }) =>
      uploadFile(api.imports.upload, file, { query: saleMonth ? { saleMonth } : {} }),
    onSuccess: (item) => {
      router.push(`/imports/${item.id}`);
      return queries.invalidateQueries({ queryKey: ['imports'] });
    },
  });
  return (
    <Dialog
      title="Upload orders CSV"
      description="The rows are checked first. Nothing is saved until you choose Save as orders."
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
            upload.mutate({ file, saleMonth: String(form.get('saleMonth') ?? '') });
          }
        }}
      >
        <TextField label="File" name="file" type="file" accept=".csv,text/csv" required />
        <TextField
          label="Month of the file"
          name="saleMonth"
          type="month"
          pattern="\d{4}-\d{2}"
          placeholder="YYYY-MM"
          hint="For a monthly export, such as one Notion database. A row with a blank sale date gets the first day of this month, and the file then needs no sale date column."
        />
        <ErrorNotice error={upload.error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" pending={upload.isPending}>
            Upload and check
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
