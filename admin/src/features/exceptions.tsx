'use client';

import { api, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Tag, type Tone } from '@/components/ui/feedback';
import { SelectField, TextArea } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';
import { formatTime, humanize } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useFilters, usePages } from '@/lib/use-filters';

type Exception = ResponseOf<typeof api.exceptions.list>['items'][number];

const SEVERITIES: Readonly<Record<Exception['severity'], [label: string, tone: Tone]>> = {
  info: ['For information', 'neutral'],
  warning: ['Check', 'warning'],
  error: ['Fix now', 'critical'],
};
const STATUSES = ['open', 'in_progress', 'resolved', 'ignored'] as const;
const FILTERS = ['ruleCode', 'status'] as const;

const columns: ColumnDef<Exception>[] = [
  {
    id: 'problem',
    header: 'Problem',
    cell: ({ row: { original: exception } }) => {
      const [label, tone] = SEVERITIES[exception.severity];
      return (
        <div className="max-w-xl min-w-64">
          <Tag tone={tone}>{label}</Tag> {exception.message}
          {exception.resolution && <p className="text-muted">{exception.resolution}</p>}
        </div>
      );
    },
  },
  {
    id: 'record',
    header: 'Where',
    cell: ({ row: { original: exception } }) => {
      const { orderId, importId, customerName } = exception;
      const href = orderId ? `/orders/${orderId}` : importId && `/imports/${importId}`;
      return (
        href && (
          <Link href={href} className="font-semibold text-primary hover:underline">
            {orderId ? customerName || 'Order' : 'Import'}
          </Link>
        )
      );
    },
  },
  {
    id: 'found',
    header: 'Found',
    cell: ({ row }) => (
      <span className="whitespace-nowrap">{formatTime(row.original.createdAt)}</span>
    ),
  },
  {
    id: 'assignee',
    header: 'Assigned to',
    cell: ({ row }) => row.original.assignee?.name ?? '—',
  },
  {
    id: 'actions',
    header: () => <span className="sr-only">Actions</span>,
    cell: ({ row }) => <RowActions exception={row.original} />,
  },
];

function RowActions({ exception }: { exception: Exception }) {
  const { can, user } = useSession();
  const take = useAction(api.exceptions.update, ['exceptions'], () => {
    toast.success('Assigned to you');
  });
  const isOpen = exception.status === 'open' || exception.status === 'in_progress';
  if (!isOpen) return <Tag>{humanize(exception.status)}</Tag>;
  if (!can('exceptions.resolve')) return null;
  return (
    <div className="flex justify-end gap-1">
      {exception.assignee?.id !== user.id && (
        <Button
          variant="quiet"
          pending={take.isPending}
          onClick={() =>
            take.mutate(
              {
                request: {
                  params: { id: exception.id },
                  body: { assigneeId: user.id, status: 'in_progress' },
                },
                version: exception.version,
              },
              { onError: (error) => toast.error(error.message) },
            )
          }
        >
          Take
        </Button>
      )}
      <SettleButton exception={exception} />
    </div>
  );
}

/** Closes a problem, with the explanation that the rules require. */
export function SettleButton({ exception }: { exception: Exception }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<'resolved' | 'ignored'>('resolved');
  const settle = useAction(api.exceptions.update, ['exceptions', 'orders'], () => {
    setOpen(false);
    toast.success('Problem settled');
  });
  return (
    <>
      <Button onClick={() => setOpen(true)}>Settle</Button>
      <Dialog
        title="Settle this problem"
        description={exception.message}
        open={open}
        onClose={() => setOpen(false)}
      >
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const resolution = String(new FormData(event.currentTarget).get('resolution'));
            settle.mutate({
              request: { params: { id: exception.id }, body: { status, resolution } },
              version: exception.version,
            });
          }}
        >
          <SelectField
            label="How"
            options={[
              ['resolved', 'It is fixed. Show it again if it comes back'],
              ['ignored', 'It is fine. Do not show it again'],
            ]}
            value={status}
            onChange={(event) => setStatus(event.target.value as typeof status)}
          />
          <TextArea label="What did you find?" name="resolution" required />
          <ErrorNotice error={settle.error} />
          <Button type="submit" variant="primary" pending={settle.isPending}>
            Settle problem
          </Button>
        </form>
      </Dialog>
    </>
  );
}

export function ExceptionsPage() {
  const { values, set } = useFilters(FILTERS);
  const status = STATUSES.find((name) => name === values.status);
  const pages = usePages(JSON.stringify(values));
  const summary = useApi(api.exceptions.summary);
  const query = useApi(api.exceptions.list, {
    query: {
      ...(values.ruleCode && { ruleCode: values.ruleCode }),
      ...(status && { status }),
      ...(pages.cursor && { cursor: pages.cursor }),
    },
  });
  return (
    <Page title="Exceptions" about="Problems that need a decision from a person.">
      <Panel flush>
        <div className="grid gap-2 border-b p-4 sm:grid-cols-[2fr_1fr]">
          <SelectField
            compact
            label="Problem"
            empty="All problems"
            options={(summary.data?.items ?? []).map(
              (item) => [item.ruleCode, `${item.message} (${item.count})`] as const,
            )}
            value={values.ruleCode ?? ''}
            onChange={(event) => set({ ruleCode: event.target.value })}
          />
          <SelectField
            compact
            label="State"
            empty="Not settled"
            options={STATUSES.map((name) => [name, humanize(name)] as const)}
            value={status ?? ''}
            onChange={(event) => set({ status: event.target.value })}
          />
        </div>
        <DataTable
          label="Exceptions"
          query={query}
          columns={columns}
          pages={pages}
          empty={<Empty title="Nothing to settle">New problems appear here on their own.</Empty>}
        />
      </Panel>
    </Page>
  );
}
