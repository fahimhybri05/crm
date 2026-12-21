'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { Link2, Pencil } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { COMMISSION_LABELS, LineStatus, serviceLabel } from '@/components/line-status';
import { Facts, Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { ErrorNotice, Loading, Notice, Tag } from '@/components/ui/feedback';
import { TextArea } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';
import { formatDate, formatMoney, formatTime, humanize } from '@/lib/format';
import { useSession } from '@/lib/session';
import { SettleButton } from './exceptions';
import { EditOrderDialog, PayoutDialog, TransitionDialog } from './order-dialogs';

export type Order = ResponseOf<typeof api.orders.get>;

export function OrderPage({ id }: { id: string }) {
  const { data: order, error, refetch } = useApi(api.orders.get, { params: { id } });
  if (error) {
    return (
      <Page title="Order">
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      </Page>
    );
  }
  return order ? <OrderView order={order} /> : <Loading />;
}

function OrderView({ order }: { order: Order }) {
  const { can } = useSession();
  const [dialog, setDialog] = useState<'service' | 'commission' | 'edit'>();
  const close = () => setDialog(undefined);
  const canForce = can('orders.override');
  return (
    <Page
      title={order.customer.name || 'No name'}
      about={order.accountNumber ?? 'No account number'}
      back={{ href: '/orders', label: 'Orders' }}
      actions={
        can('orders.edit') && (
          <Button onClick={() => setDialog('edit')}>
            <Pencil aria-hidden />
            Edit details
          </Button>
        )
      }
    >
      <section
        aria-label="Status"
        className="flex flex-wrap items-center gap-x-8 gap-y-4 rounded-lg border bg-surface px-5 py-4"
      >
        <div className="text-lg">
          <LineStatus service={order.serviceStatus} commission={order.commissionStatus} />
        </div>
        <div className="flex flex-wrap gap-2">
          {can('orders.transition') && (order.allowedServiceStatuses.length > 0 || canForce) && (
            <Button variant="primary" onClick={() => setDialog('service')}>
              Update service
            </Button>
          )}
          {can('payouts.record') && (order.allowedCommissionStatuses.length > 0 || canForce) && (
            <Button onClick={() => setDialog('commission')}>Update commission</Button>
          )}
        </div>
        {order.isRenewal && <Tag>Renewal</Tag>}
      </section>
      {order.openExceptions > 0 && can('exceptions.view') && <OrderExceptions order={order} />}
      <div className="grid items-start gap-5 lg:grid-cols-[1fr_1.35fr]">
        <div className="grid gap-5">
          <Panel title="Sale">
            <Facts
              items={[
                ['Sold', formatDate(order.saleDate)],
                ['Install', formatDate(order.installDate)],
                ['Products', order.products.map((product) => product.name).join(', ') || null],
                ['Provider', humanize(order.provider)],
                ['Order number', order.orderNumber],
                ['Agent', order.agent.name],
                ['Assigned to', order.assignedEmployee?.name ?? null],
                ['Credit rule', humanize(order.attributionRule)],
                ['Portal login', order.portalLogin],
                ['Source', order.source.name],
                ['Last changed', formatTime(order.updatedAt)],
              ]}
            />
            {order.relatedOrderId && (
              <Link
                href={`/orders/${order.relatedOrderId}`}
                className="mt-3 inline-flex items-center gap-1.5 text-primary hover:underline"
              >
                <Link2 className="size-4" aria-hidden />
                {order.linkType === 'renewal'
                  ? 'Renewal of an earlier order'
                  : 'Added to an earlier order'}
              </Link>
            )}
          </Panel>
          <Panel title="Customer">
            <Facts
              items={[
                ['Phone', order.contact.phone],
                ['Email', order.contact.email],
                [
                  'Area',
                  order.address &&
                    [order.address.city, order.address.province, order.address.postalCode]
                      .filter(Boolean)
                      .join(', '),
                ],
              ]}
            />
            {can('customers.view') && (
              <Link
                href={`/customers/${order.customer.id}`}
                className="mt-3 inline-block text-primary hover:underline"
              >
                Open customer
              </Link>
            )}
          </Panel>
        </div>
        <History orderId={order.id} />
      </div>
      <TransitionDialog order={order} open={dialog === 'service'} onClose={close} />
      <PayoutDialog order={order} open={dialog === 'commission'} onClose={close} />
      <EditOrderDialog order={order} open={dialog === 'edit'} onClose={close} />
    </Page>
  );
}

function OrderExceptions({ order }: { order: Order }) {
  const { can } = useSession();
  const { data, error, refetch } = useApi(api.exceptions.list, { query: { orderId: order.id } });
  const update = useAction(api.orders.update, ['orders', 'exceptions'], () => {
    toast.success('Agent confirmed');
  });
  return (
    <div className="grid gap-2">
      <ErrorNotice error={error} onRetry={() => void refetch()} />
      {data?.items.map((exception) => (
        <Notice key={exception.id}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="max-w-prose">{exception.message}</p>
            {exception.ruleCode === 'R8' && can('orders.reassign_agent') && (
              <Button
                pending={update.isPending}
                onClick={() =>
                  update.mutate({
                    request: { params: { id: order.id }, body: { confirmAgent: true } },
                    version: order.version,
                  })
                }
              >
                Keep {order.agent.name}
              </Button>
            )}
            {can('exceptions.resolve') && <SettleButton exception={exception} />}
          </div>
        </Notice>
      ))}
      <ErrorNotice error={update.error} />
    </div>
  );
}

type Entry = ResponseOf<typeof api.orders.timeline>['items'][number];

function describeEntry(entry: Entry): string {
  if (entry.kind === 'note') return 'Note';
  const isService = entry.kind === 'service';
  const name = (status: string) =>
    isService
      ? serviceLabel(status as Order['serviceStatus'])
      : COMMISSION_LABELS[status as Order['commissionStatus']];
  const subject = isService ? 'Service' : 'Commission';
  return entry.from
    ? `${subject}: ${name(entry.from)} to ${name(entry.to ?? '')}`
    : `${subject}: ${name(entry.to ?? '')}`;
}

const DOTS = { service: 'bg-service', payout: 'bg-commission', note: 'bg-muted' } as const;

function History({ orderId }: { orderId: string }) {
  const { data, error, isPending, refetch } = useApi(api.orders.timeline, {
    params: { id: orderId },
  });
  const [note, setNote] = useState('');
  const add = useAction(api.orders.addNote, ['orders'], () => {
    setNote('');
    toast.success('Note added');
  });
  return (
    <Panel title="History">
      <form
        className="mb-5 grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          add.mutate({ request: { params: { id: orderId }, body: { body: note } } });
        }}
      >
        <TextArea
          compact
          label="New note"
          rows={2}
          placeholder="Write a note"
          value={note}
          error={add.error?.message}
          onChange={(event) => setNote(event.target.value)}
        />
        <Button
          type="submit"
          className="justify-self-end"
          pending={add.isPending}
          disabled={!note.trim()}
        >
          Add note
        </Button>
      </form>
      {isPending && <Loading />}
      <ErrorNotice error={error} onRetry={() => void refetch()} />
      <ol className="grid">
        {data?.items.map((entry) => (
          <li key={entry.id} className="relative grid gap-0.5 border-l pb-5 pl-5 last:pb-0">
            <span
              className={`absolute top-1.5 -left-[5px] size-2.5 rounded-full ring-4 ring-surface ${DOTS[entry.kind]}`}
              aria-hidden
            />
            <p className="font-medium">
              {describeEntry(entry)} {entry.forced && <Tag tone="warning">Forced</Tag>}
            </p>
            {(entry.amountCents !== null || entry.payPeriod || entry.reference) && (
              <p>
                {[
                  entry.amountCents !== null && formatMoney(entry.amountCents),
                  entry.payPeriod && `period ${entry.payPeriod}`,
                  entry.reference && `reference ${entry.reference}`,
                ]
                  .filter(Boolean)
                  .join(', ')}
              </p>
            )}
            {entry.text && <p className="whitespace-pre-wrap">{entry.text}</p>}
            {entry.legacyValue && <p className="text-muted">Spreadsheet: {entry.legacyValue}</p>}
            <p className="text-sm text-muted">
              {formatTime(entry.at)}, {entry.actor}
              {entry.origin !== 'user' && ` (${humanize(entry.origin).toLowerCase()})`}
            </p>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
