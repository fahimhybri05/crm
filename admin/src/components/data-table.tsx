'use client';

import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { Pages } from '@/lib/use-filters';
import { Button } from './ui/button';
import { ErrorNotice, Loading } from './ui/feedback';

declare module '@tanstack/react-table' {
  // The names of the type parameters must match the library's own declaration.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    numeric?: boolean;
  }
}

/** The parts of a query result that the table shows. */
interface TableQuery<Row> {
  data: { items: Row[]; nextCursor?: string | null } | undefined;
  error: Error | null;
  isPending: boolean;
  isPlaceholderData: boolean;
  refetch: () => unknown;
}

interface Props<Row> {
  /** Names the table for screen readers. */
  label: string;
  query: TableQuery<Row>;
  columns: ColumnDef<Row>[];
  pages?: Pages;
  empty: ReactNode;
}

/** The one table for every list. The server pages, sorts and filters. */
export function DataTable<Row>({ label, query, columns, pages, empty }: Props<Row>) {
  const { data, error, isPending, isPlaceholderData, refetch } = query;
  const table = useReactTable({
    data: data?.items ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
  });
  if (isPending) return <Loading />;
  if (error && !data) {
    return (
      <div className="p-5">
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      </div>
    );
  }
  const next = data?.nextCursor;
  return (
    <div className={cn(isPlaceholderData && 'opacity-60')} aria-busy={isPlaceholderData}>
      {data?.items.length === 0 ? (
        empty
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse" aria-label={label}>
            <thead>
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id} className="border-b text-left text-muted">
                  {group.headers.map(({ id, column, getContext }) => (
                    <th
                      key={id}
                      scope="col"
                      className={cn(
                        'px-3 py-2.5 font-medium whitespace-nowrap first:pl-5 last:pr-5',
                        column.columnDef.meta?.numeric && 'text-right',
                      )}
                    >
                      {flexRender(column.columnDef.header, getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => (
                <tr key={row.id} className="border-b last:border-0 hover:bg-ground">
                  {row.getVisibleCells().map(({ id, column, getContext }) => (
                    <td
                      key={id}
                      className={cn(
                        'px-3 py-2.5 align-middle first:pl-5 last:pr-5',
                        column.columnDef.meta?.numeric && 'text-right',
                      )}
                    >
                      {flexRender(column.columnDef.cell, getContext())}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages && (next || pages.number > 1) && (
        <nav aria-label="Pages" className="flex items-center justify-end gap-2 border-t px-5 py-3">
          <span className="mr-auto text-muted">Page {pages.number}</span>
          <Button onClick={pages.previous} disabled={pages.number === 1}>
            Previous
          </Button>
          <Button onClick={() => next && pages.next(next)} disabled={!next || isPlaceholderData}>
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}
