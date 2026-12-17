'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { DataTable, type GridSelection } from '@/components/data-table';
import type { FilterChipItem } from '@/components/filter-bar';
import { Facts, Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Drawer } from '@/components/ui/drawer';
import { Empty, ErrorNotice, Tag, type Tone } from '@/components/ui/feedback';
import { CheckField, SelectField, TextArea, TextField, type Option } from '@/components/ui/field';
import { callApi, useAction, useApi, usePaginatedApi } from '@/lib/api';
import { formatTime, humanize } from '@/lib/format';
import { useSession } from '@/lib/session';
import { useFilters } from '@/lib/use-filters';

type Exception = ResponseOf<typeof api.exceptions.list>['items'][number];

const SEVERITIES: Readonly<Record<Exception['severity'], [label: string, tone: Tone]>> = {
  info: ['For information', 'neutral'],
  warning: ['Check', 'warning'],
  error: ['Fix now', 'critical'],
};
const SEVERITY_OPTIONS: Option[] = [
  ['error', 'Fix now'],
  ['warning', 'Check'],
  ['info', 'For information'],
];
const STATUSES = ['open', 'in_progress', 'resolved', 'ignored'] as const;
const STATUS_OPTIONS: Option[] = STATUSES.map((name) => [name, humanize(name)]);
const FILTERS = ['ruleCode', 'status', 'severity', 'assigneeId', 'orderId', 'limit'] as const;
const VALID_LIMITS = new Set([25, 50, 100, 200]);
const uuidSchema = z.uuid();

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
  const { can, user } = useSession();
  const canResolve = can('exceptions.resolve');
  const queryClient = useQueryClient();
  const { values, set } = useFilters(FILTERS);
  const status = STATUSES.find((name) => name === values.status);
  const severity = (['error', 'warning', 'info'] as const).find((name) => name === values.severity);
  const assigneeId = uuidSchema.safeParse(values.assigneeId).success
    ? values.assigneeId
    : undefined;
  const orderId = uuidSchema.safeParse(values.orderId).success ? values.orderId : undefined;
  const parsedLimit = Number(values.limit);
  const limit = VALID_LIMITS.has(parsedLimit) ? parsedLimit : 50;

  const [preview, setPreview] = useState<Exception | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkTaking, setBulkTaking] = useState(false);
  const [bulkSettleOpen, setBulkSettleOpen] = useState(false);

  const filterKey = JSON.stringify({
    ruleCode: values.ruleCode,
    status,
    severity,
    assigneeId,
    orderId,
    limit,
  });
  const summary = useApi(api.exceptions.summary);
  const usersQuery = useApi(
    api.users.list,
    { query: { limit: 200 } },
    { enabled: can('users.manage'), staleTime: 5 * 60_000 },
  );
  const paged = usePaginatedApi(
    api.exceptions.list,
    {
      query: {
        limit,
        ...(values.ruleCode && { ruleCode: values.ruleCode }),
        ...(status && { status }),
        ...(severity && { severity }),
        ...(assigneeId && { assigneeId }),
        ...(orderId && { orderId }),
      },
    },
    { filterKey },
  );

  const activePreview = preview
    ? (paged.query.data?.items.find((item) => item.id === preview.id) ?? preview)
    : null;

  const ruleOptions = useMemo<Option[]>(
    () =>
      (summary.data?.items ?? []).map(
        (item) => [item.ruleCode, `${item.message} (${item.count})`] as const,
      ),
    [summary.data],
  );
  const userOptions = useMemo<Option[]>(
    () =>
      can('users.manage')
        ? (usersQuery.data?.items ?? []).map((member) => [member.id, member.displayName] as const)
        : [[user.id, 'Assigned to me'] as const],
    [can, user.id, usersQuery.data],
  );

  const columns = useMemo<ColumnDef<Exception>[]>(
    () => [
      {
        id: 'problem',
        header: 'Problem',
        accessorFn: (exception) =>
          `${exception.severity} ${exception.ruleCode} ${exception.message}`,
        meta: {
          hideable: false,
          headerFilter: {
            type: 'custom',
            active: Boolean(values.ruleCode || status || severity),
            onClear: () => set({ ruleCode: '', status: '', severity: '' }),
            render: () => (
              <div className="grid gap-2">
                <SelectField
                  label="Problem"
                  empty="All problems"
                  options={ruleOptions}
                  value={values.ruleCode ?? ''}
                  onChange={(event) => set({ ruleCode: event.target.value })}
                />
                <SelectField
                  label="State"
                  empty="Not settled"
                  options={STATUS_OPTIONS}
                  value={status ?? ''}
                  onChange={(event) => set({ status: event.target.value })}
                />
                <SelectField
                  label="Urgency"
                  empty="All urgency"
                  options={SEVERITY_OPTIONS}
                  value={severity ?? ''}
                  onChange={(event) => set({ severity: event.target.value })}
                />
              </div>
            ),
          },
        },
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
        accessorFn: (exception) =>
          exception.customerName ?? (exception.importId ? 'Import' : 'Order'),
        meta: {
          headerFilter: {
            type: 'text',
            value: values.orderId ?? '',
            onChange: (next) => set({ orderId: next.trim() }),
            placeholder: 'Order UUID…',
          },
        },
        cell: ({ row: { original: exception } }) => {
          const { orderId: oid, importId, customerName } = exception;
          const href = oid ? `/orders/${oid}` : importId && `/imports/${importId}`;
          return (
            href && (
              <Link href={href} className="font-semibold text-primary hover:underline">
                {oid ? customerName || 'Order' : 'Import'}
              </Link>
            )
          );
        },
      },
      {
        id: 'found',
        header: 'Found',
        accessorKey: 'createdAt',
        meta: { filterVariant: 'dateRange' },
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatTime(row.original.createdAt)}</span>
        ),
      },
      {
        id: 'assignee',
        header: 'Assigned to',
        accessorFn: (exception) => exception.assignee?.name ?? 'Unassigned',
        meta: {
          headerFilter: {
            type: 'singleSelect',
            value: assigneeId ?? '',
            options: userOptions,
            onChange: (next) => set({ assigneeId: next }),
          },
        },
        cell: ({ row }) => row.original.assignee?.name ?? '—',
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        enableSorting: false,
        meta: { hideable: false, pinned: 'right' },
        cell: ({ row }) => <RowActions exception={row.original} />,
      },
    ],
    [assigneeId, ruleOptions, set, severity, status, userOptions, values.orderId, values.ruleCode],
  );

  const chips: FilterChipItem[] = [
    ...(values.ruleCode
      ? [
          {
            key: 'ruleCode',
            label: 'Rule',
            value: ruleOptions.find(([code]) => code === values.ruleCode)?.[1] ?? values.ruleCode,
            onClear: () => set({ ruleCode: '' }),
          },
        ]
      : []),
    ...(status
      ? [
          {
            key: 'status',
            label: 'State',
            value: humanize(status),
            onClear: () => set({ status: '' }),
          },
        ]
      : []),
    ...(severity
      ? [
          {
            key: 'severity',
            label: 'Urgency',
            value: SEVERITIES[severity][0],
            onClear: () => set({ severity: '' }),
          },
        ]
      : []),
    ...(assigneeId
      ? [
          {
            key: 'assigneeId',
            label: 'Assigned to',
            value:
              assigneeId === user.id
                ? 'Me'
                : (userOptions.find(([id]) => id === assigneeId)?.[1] ?? assigneeId),
            onClear: () => set({ assigneeId: '' }),
          },
        ]
      : []),
    ...(orderId
      ? [
          {
            key: 'orderId',
            label: 'Order',
            value: orderId,
            onClear: () => set({ orderId: '' }),
          },
        ]
      : []),
  ];

  const clearAll = () =>
    set({ ruleCode: '', status: '', severity: '', assigneeId: '', orderId: '' });

  const handleBulkTake = async (rows: Exception[], clear: () => void) => {
    setBulkTaking(true);
    let updated = 0;
    let failed = 0;
    for (const item of rows) {
      try {
        await callApi(
          api.exceptions.update,
          { params: { id: item.id }, body: { assigneeId: user.id, status: 'in_progress' } },
          { version: item.version },
        );
        updated += 1;
      } catch {
        failed += 1;
      }
    }
    setBulkTaking(false);
    await queryClient.invalidateQueries({ queryKey: ['exceptions'] });
    clear();
    if (updated > 0) toast.success(`Assigned ${updated} problem${updated === 1 ? '' : 's'} to you`);
    if (failed > 0) {
      toast.error(`${failed} could not be updated — refresh to see latest state`);
    }
  };

  const selection: GridSelection<Exception> | undefined = canResolve
    ? {
        selectedIds,
        onChange: setSelectedIds,
        isRowSelectable: (item) => item.status === 'open' || item.status === 'in_progress',
        renderBulkBar: (selectedRows, clear) => (
          <>
            <Button
              variant="secondary"
              className="h-8 px-3 text-xs"
              pending={bulkTaking}
              onClick={() => void handleBulkTake(selectedRows, clear)}
            >
              Take selected
            </Button>
            <Button
              variant="primary"
              className="h-8 px-3 text-xs"
              disabled={bulkTaking}
              onClick={() => setBulkSettleOpen(true)}
            >
              Settle selected
            </Button>
          </>
        ),
      }
    : undefined;

  const selectedRowsForDialog = (paged.query.data?.items ?? []).filter((item) =>
    selectedIds.has(item.id),
  );

  return (
    <ViewportPage>
      <Panel flush fillHeight>
        <DataTable
          title="Exceptions"
          titleAs="h1"
          subtitle="Problems that need a decision from a person."
          label="Exceptions"
          gridId="exceptions"
          fillHeight
          query={paged.query}
          columns={columns}
          pages={paged.pages}
          infinite={paged.infinite}
          paginationMode={paged.paginationMode}
          onPaginationModeChange={paged.setPaginationMode}
          scrollResetKey={paged.scrollResetKey}
          getRowId={(item) => item.id}
          activeRowId={activePreview?.id}
          onRowClick={(item) => setPreview(item)}
          selection={selection}
          toolbarExtra={
            <div className="flex flex-wrap items-center gap-2">
              <SelectField
                compact
                className="w-44"
                label="Problem"
                empty="All problems"
                options={ruleOptions}
                value={values.ruleCode ?? ''}
                onChange={(event) => set({ ruleCode: event.target.value })}
              />
              <SelectField
                compact
                className="w-36"
                label="State"
                empty="Not settled"
                options={STATUS_OPTIONS}
                value={status ?? ''}
                onChange={(event) => set({ status: event.target.value })}
              />
            </div>
          }
          extraFilters={{
            activeCount: chips.length,
            onClear: clearAll,
            render: (close) => (
              <div className="grid gap-3">
                <SelectField
                  label="Urgency"
                  empty="All urgency"
                  options={SEVERITY_OPTIONS}
                  value={severity ?? ''}
                  onChange={(event) => set({ severity: event.target.value })}
                />
                {can('users.manage') ? (
                  <SelectField
                    label="Assigned to"
                    empty="Anyone"
                    options={userOptions}
                    value={assigneeId ?? ''}
                    onChange={(event) => set({ assigneeId: event.target.value })}
                  />
                ) : (
                  <CheckField
                    label="Assigned to me only"
                    checked={assigneeId === user.id}
                    onChange={(event) => set({ assigneeId: event.target.checked ? user.id : '' })}
                  />
                )}
                <TextField
                  label="Order ID"
                  placeholder="UUID of a specific order"
                  value={values.orderId ?? ''}
                  error={
                    values.orderId && !orderId
                      ? 'Enter a complete order UUID to filter.'
                      : undefined
                  }
                  onChange={(event) => set({ orderId: event.target.value.trim() })}
                />
                <div className="flex justify-end border-t pt-2">
                  <Button variant="primary" className="h-8 px-3 text-xs" onClick={close}>
                    Done
                  </Button>
                </div>
              </div>
            ),
          }}
          activeChips={chips}
          onClearAllFilters={clearAll}
          pageSize={{
            value: limit,
            onChange: (nextLimit) => set({ limit: String(nextLimit) }),
          }}
          empty={
            <Empty
              illustration="all-clear"
              title="Nothing to settle"
              description="New problems appear here on their own."
            />
          }
        />
      </Panel>

      <ExceptionQuickLook exception={activePreview} onClose={() => setPreview(null)} />

      <BulkSettleDialog
        rows={selectedRowsForDialog}
        open={bulkSettleOpen}
        onClose={() => setBulkSettleOpen(false)}
        onDone={() => {
          setBulkSettleOpen(false);
          setSelectedIds(new Set());
        }}
      />
    </ViewportPage>
  );
}

function ExceptionQuickLook({
  exception,
  onClose,
}: {
  exception: Exception | null;
  onClose: () => void;
}) {
  const { can, user } = useSession();
  const [status, setStatus] = useState<'resolved' | 'ignored'>('resolved');
  const take = useAction(api.exceptions.update, ['exceptions'], () => {
    toast.success('Assigned to you');
  });
  const settle = useAction(api.exceptions.update, ['exceptions', 'orders'], () => {
    toast.success('Problem settled');
    onClose();
  });

  if (!exception) return null;
  const [severityLabel, tone] = SEVERITIES[exception.severity];
  const isOpen = exception.status === 'open' || exception.status === 'in_progress';
  const recordHref = exception.orderId
    ? `/orders/${exception.orderId}`
    : exception.importId
      ? `/imports/${exception.importId}`
      : null;

  return (
    <Drawer
      open
      onClose={onClose}
      title={exception.customerName ?? (exception.importId ? 'Import problem' : 'Problem')}
      subtitle={`${exception.ruleCode} · Found ${formatTime(exception.createdAt)}`}
      headerExtra={
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Tag tone={tone}>{severityLabel}</Tag>
          <Tag>{humanize(exception.status)}</Tag>
        </div>
      }
      footer={
        recordHref && (
          <div className="flex justify-end">
            <Button asChild variant="secondary">
              <Link href={recordHref}>
                <span>{exception.orderId ? 'Open order' : 'Open import'}</span>
                <ArrowUpRight aria-hidden />
              </Link>
            </Button>
          </div>
        )
      }
    >
      <div className="grid gap-5">
        <p className="text-base font-medium text-ink">{exception.message}</p>

        <div className="rounded-2xl border bg-surface/60 p-4 backdrop-blur-xs">
          <Facts
            items={[
              ['Rule', exception.ruleCode],
              ['State', humanize(exception.status)],
              ['Assigned to', exception.assignee?.name ?? 'Unassigned'],
              ['Found', formatTime(exception.createdAt)],
              ['Resolution', exception.resolution],
            ]}
          />
        </div>

        {isOpen && can('exceptions.resolve') && (
          <div className="grid gap-4 rounded-2xl border bg-surface/60 p-4 backdrop-blur-xs">
            {exception.assignee?.id !== user.id && (
              <div className="flex items-center justify-between gap-3 border-b pb-3">
                <span className="text-xs text-muted">Assign to yourself before settling</span>
                <Button
                  variant="secondary"
                  className="h-8 px-3 text-xs"
                  pending={take.isPending}
                  onClick={() =>
                    take.mutate({
                      request: {
                        params: { id: exception.id },
                        body: { assigneeId: user.id, status: 'in_progress' },
                      },
                      version: exception.version,
                    })
                  }
                >
                  Take problem
                </Button>
              </div>
            )}

            <form
              key={exception.id}
              className="grid gap-3"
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
                label="Settle how"
                options={[
                  ['resolved', 'It is fixed. Show it again if it comes back'],
                  ['ignored', 'It is fine. Do not show it again'],
                ]}
                value={status}
                onChange={(event) => setStatus(event.target.value as typeof status)}
              />
              <TextArea label="What did you find?" name="resolution" required />
              <ErrorNotice error={take.error ?? settle.error} />
              <Button type="submit" variant="primary" pending={settle.isPending}>
                Settle problem
              </Button>
            </form>
          </div>
        )}
      </div>
    </Drawer>
  );
}

function BulkSettleDialog({
  rows,
  open,
  onClose,
  onDone,
}: {
  rows: readonly Exception[];
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<'resolved' | 'ignored'>('resolved');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  return (
    <Dialog
      title={`Settle ${rows.length} selected problem${rows.length === 1 ? '' : 's'}`}
      description="Applies the same decision and explanation to every selected open exception."
      open={open}
      onClose={() => {
        if (!pending) {
          setError(null);
          onClose();
        }
      }}
    >
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          const resolution = String(
            new FormData(event.currentTarget).get('resolution') ?? '',
          ).trim();
          if (!resolution) return;
          setPending(true);
          setError(null);
          let settled = 0;
          let failed = 0;
          for (const item of rows) {
            try {
              await callApi(
                api.exceptions.update,
                { params: { id: item.id }, body: { status, resolution } },
                { version: item.version },
              );
              settled += 1;
            } catch (err) {
              failed += 1;
              if (err instanceof Error) setError(err);
            }
          }
          setPending(false);
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['exceptions'] }),
            queryClient.invalidateQueries({ queryKey: ['orders'] }),
          ]);
          if (settled > 0) {
            toast.success(`Settled ${settled} problem${settled === 1 ? '' : 's'}`);
          }
          if (failed === 0) {
            onDone();
          } else {
            toast.error(`${failed} could not be settled`);
          }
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
        <ErrorNotice error={error} />
        <Button type="submit" variant="primary" pending={pending}>
          Settle selected ({rows.length})
        </Button>
      </form>
    </Dialog>
  );
}
