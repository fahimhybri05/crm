'use client';

import { api, type ResponseOf } from '@crm/contracts';
import type { ColumnDef } from '@tanstack/react-table';
import { Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { Panel, ViewportPage } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Notice } from '@/components/ui/feedback';
import { TextArea } from '@/components/ui/field';
import { ApiProblem, useAction, usePaginatedApi } from '@/lib/api';
import { formatDate, formatTime } from '@/lib/format';
import { useSession } from '@/lib/session';
import type { Order } from './order';

type Deleted = ResponseOf<typeof api.orders.deleted>['items'][number];

const DELETABLE_STAGES = new Set(['draft', 'cancelled']);
const DELETABLE_COMMISSION = new Set(['not_due', 'void']);

/** Deletes a settled order after the user names it and gives a reason. */
export function DeleteOrder({ order }: { order: Order }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const name = order.customer.name || 'this order';
  const settled =
    DELETABLE_STAGES.has(order.serviceStatus) && DELETABLE_COMMISSION.has(order.commissionStatus);
  const remove = useAction(
    api.orders.remove,
    ['orders', 'customers', 'exceptions', 'reports'],
    () => {
      toast.success(`Deleted the order of ${name}`);
      router.push('/orders');
    },
  );
  const close = () => {
    setOpen(false);
    setReason('');
    remove.reset();
  };
  return (
    <>
      <Button
        variant="quiet"
        className="text-critical hover:bg-critical/10"
        onClick={() => setOpen(true)}
      >
        <Trash2 aria-hidden />
        Delete
      </Button>
      <Dialog
        title={`Delete the order of ${name}?`}
        description={`Account ${order.accountNumber ?? 'not set'}, sold ${formatDate(order.saleDate)}. It leaves every list and report, and can be restored under Deleted orders.`}
        open={open}
        onClose={close}
      >
        {settled ? (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              remove.mutate({
                request: { params: { id: order.id }, body: { reason: reason.trim() } },
                version: order.version,
              });
            }}
          >
            <TextArea
              label="Reason"
              required
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <ErrorNotice error={remove.error} />
            <Button
              type="submit"
              variant="danger"
              pending={remove.isPending}
              disabled={!reason.trim()}
            >
              Delete order of {name}
            </Button>
          </form>
        ) : (
          <Notice>
            Only a draft or cancelled order with no commission owed can be deleted. Cancel this
            order first; its commission is then voided or clawed back as usual.
          </Notice>
        )}
      </Dialog>
    </>
  );
}

function RestoreOrder({ order }: { order: Deleted }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { can } = useSession();
  const [reason, setReason] = useState('');
  const [duplicateReason, setDuplicateReason] = useState('');
  const restore = useAction(
    api.orders.restore,
    ['orders', 'customers', 'exceptions', 'reports'],
    () => {
      toast.success(`Restored the order of ${order.customerName}`);
      router.push(`/orders/${order.id}`);
    },
  );
  const duplicate =
    restore.error instanceof ApiProblem && restore.error.problem.code === 'duplicate_account';
  return (
    <>
      <Button
        variant="quiet"
        className="h-7 px-2 text-xs"
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        Restore
      </Button>
      <Dialog
        title={`Restore the order of ${order.customerName}?`}
        description="The business rules check it again, so its problems reopen if they still apply."
        open={open}
        onClose={() => setOpen(false)}
      >
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            restore.mutate({
              request: {
                params: { id: order.id },
                body: {
                  reason: reason.trim(),
                  ...(duplicateReason.trim() && { duplicateReason: duplicateReason.trim() }),
                },
              },
            });
          }}
        >
          <TextArea
            label="Reason"
            required
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <ErrorNotice error={restore.error} />
          {duplicate && can('orders.override') && (
            <TextArea
              label="Why restore it next to the other order on this account?"
              maxLength={500}
              value={duplicateReason}
              onChange={(event) => setDuplicateReason(event.target.value)}
            />
          )}
          <Button
            type="submit"
            variant="primary"
            pending={restore.isPending}
            disabled={!reason.trim()}
          >
            {duplicate && duplicateReason.trim() ? 'Restore anyway' : 'Restore order'}
          </Button>
        </form>
      </Dialog>
    </>
  );
}

const columns: ColumnDef<Deleted>[] = [
  {
    id: 'customer',
    header: 'Customer',
    accessorKey: 'customerName',
    meta: { hideable: false },
  },
  { id: 'account', header: 'Account', accessorFn: (row) => row.accountNumber ?? '' },
  { id: 'sale', header: 'Sale date', accessorFn: (row) => formatDate(row.saleDate) },
  { id: 'deleted', header: 'Deleted', accessorFn: (row) => formatTime(row.deletedAt) },
  { id: 'by', header: 'Deleted by', accessorFn: (row) => row.deletedBy?.name ?? '' },
  { id: 'reason', header: 'Reason', accessorFn: (row) => row.reason ?? '' },
  {
    id: 'restore',
    header: '',
    enableSorting: false,
    meta: { hideable: false },
    cell: ({ row }) => <RestoreOrder order={row.original} />,
  },
];

export function DeletedOrdersPage() {
  const paged = usePaginatedApi(
    api.orders.deleted,
    { query: { limit: 50 } },
    { filterKey: 'deleted' },
  );
  return (
    <ViewportPage>
      <Panel flush fillHeight>
        <DataTable
          title="Deleted orders"
          titleAs="h1"
          subtitle="Orders removed from lists and reports. Restore one to bring it back."
          label="Deleted orders"
          gridId="deleted-orders"
          fillHeight
          query={paged.query}
          columns={columns}
          pages={paged.pages}
          infinite={paged.infinite}
          paginationMode={paged.paginationMode}
          onPaginationModeChange={paged.setPaginationMode}
          scrollResetKey={paged.scrollResetKey}
          empty={<Empty title="No deleted orders" description="Deleted orders appear here." />}
        />
      </Panel>
    </ViewportPage>
  );
}
