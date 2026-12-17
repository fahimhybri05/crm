'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { FileUp } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef } from 'react';
import { DataTable } from '@/components/data-table';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Empty, ErrorNotice, Tag, type Tone } from '@/components/ui/feedback';
import { uploadFile, useApi } from '@/lib/api';
import { formatNumber, formatTime } from '@/lib/format';
import { usePages } from '@/lib/use-filters';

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
    cell: ({ row }) => {
      const [label, tone] = IMPORT_STATUS[row.original.status];
      return <Tag tone={tone}>{label}</Tag>;
    },
  },
  {
    id: 'rows',
    header: 'Rows',
    meta: { numeric: true },
    cell: ({ row }) => formatNumber(row.original.rowCount),
  },
  { id: 'at', header: 'Uploaded', cell: ({ row }) => formatTime(row.original.createdAt) },
];

export function ImportsPage() {
  const router = useRouter();
  const queries = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const pages = usePages('');
  const query = useApi(api.imports.list, {
    query: { ...(pages.cursor && { cursor: pages.cursor }) },
  });
  const upload = useMutation({
    mutationFn: (file: File) => uploadFile(api.imports.upload, file),
    onSuccess: (item) => {
      router.push(`/imports/${item.id}`);
      return queries.invalidateQueries({ queryKey: ['imports'] });
    },
  });
  return (
    <Page
      title="Imports"
      about="Upload the monthly orders CSV. Nothing is saved until you have seen the result of the check. Skip the copy whose name ends in _all."
      actions={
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
            pending={upload.isPending}
            onClick={() => input.current?.click()}
          >
            <FileUp aria-hidden />
            Upload CSV
          </Button>
        </>
      }
    >
      <ErrorNotice error={upload.error} />
      <Panel flush>
        <DataTable
          label="Imports"
          query={query}
          columns={columns}
          pages={pages}
          empty={<Empty title="No imports yet">Upload a monthly CSV file to start.</Empty>}
        />
      </Panel>
    </Page>
  );
}
