'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { FileUp } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef } from 'react';
import { DataTable } from '@/components/data-table';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty, ErrorNotice, Tag, type Tone } from '@/components/ui/feedback';
import { uploadFile, usePaginatedApi } from '@/lib/api';
import { formatNumber, formatTime } from '@/lib/format';
import { useFilters } from '@/lib/use-filters';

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
  const queries = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const { values, set } = useFilters(URL_KEYS);
  const parsedLimit = Number(values.limit);
  const limit = VALID_LIMITS.has(parsedLimit) ? parsedLimit : 50;
  const filterKey = String(limit);
  const paged = usePaginatedApi(api.imports.list, { query: { limit } }, { filterKey });
  const upload = useMutation({
    mutationFn: (file: File) => uploadFile(api.imports.upload, file),
    onSuccess: (item) => {
      router.push(`/imports/${item.id}`);
      return queries.invalidateQueries({ queryKey: ['imports'] });
    },
  });
  return (
    <ViewportPage>
      <ErrorNotice error={upload.error} />
      <Panel flush fillHeight>
        <DataTable
          title="Imports"
          titleAs="h1"
          subtitle="Upload the monthly orders CSV. Skip the copy whose name ends in _all."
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
            <>
              <input
                ref={input}
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                aria-label="CSV file"
                tabIndex={-1}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) upload.mutate(file);
                  event.target.value = '';
                }}
              />
              <Button
                variant="primary"
                className="h-8 px-2.5 text-xs"
                pending={upload.isPending}
                onClick={() => input.current?.click()}
              >
                <FileUp aria-hidden />
                Upload CSV
              </Button>
            </>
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
