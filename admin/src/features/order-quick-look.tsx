'use client';

import { api } from '@crm/contracts';
import { ArrowUpRight, CircleAlert } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { describeHistoryEntry, LineStatus } from '@/components/line-status';
import { Facts } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { ErrorNotice, Loading, Tag } from '@/components/ui/feedback';
import { useApi } from '@/lib/api';
import { formatDate, formatMoney, formatTime, humanize, plural } from '@/lib/format';
import { useSession } from '@/lib/session';
import { PayoutDialog, TransitionDialog } from './order-dialogs';

/** Slide-over Quick-Look inspector for an order row. */
export function OrderQuickLook({
  orderId,
  onClose,
}: {
  orderId: string | null;
  onClose: () => void;
}) {
  const { can } = useSession();
  const [dialog, setDialog] = useState<'service' | 'commission' | null>(null);
  const enabled = Boolean(orderId);
  const orderQuery = useApi(api.orders.get, { params: { id: orderId ?? '' } }, { enabled });
  const timelineQuery = useApi(api.orders.timeline, { params: { id: orderId ?? '' } }, { enabled });
  const order = orderQuery.data;
  const canForce = can('orders.override');

  return (
    <Drawer
      open={enabled}
      onClose={() => {
        setDialog(null);
        onClose();
      }}
      title={order ? order.customer.name || 'No name' : 'Order preview'}
      subtitle={
        order ? (order.accountNumber ?? order.orderNumber ?? 'No reference number') : undefined
      }
      headerExtra={
        order && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <LineStatus
              service={order.serviceStatus}
              commission={order.commissionStatus}
              label={order.status.name}
            />
            {order.isRenewal && <Tag>Renewal</Tag>}
          </div>
        )
      }
      footer={
        order && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {can('customers.view') ? (
              <Link
                href={`/customers/${order.customer.id}`}
                className="text-xs font-medium text-primary hover:underline"
              >
                Open customer
              </Link>
            ) : (
              <span />
            )}
            <Button asChild variant="primary">
              <Link href={`/orders/${order.id}`}>
                <span>Open full order</span>
                <ArrowUpRight aria-hidden />
              </Link>
            </Button>
          </div>
        )
      }
    >
      {orderQuery.error ? (
        <ErrorNotice error={orderQuery.error} onRetry={() => void orderQuery.refetch()} />
      ) : orderQuery.isPending || !order ? (
        <Loading label="Loading order details" />
      ) : (
        <div className="grid gap-5">
          {(can('orders.transition') || can('payouts.record')) && (
            <div className="flex flex-wrap gap-2">
              {can('orders.transition') &&
                (order.allowedStatuses.some((status) => !status.needsOverride) || canForce) && (
                  <Button variant="primary" onClick={() => setDialog('service')}>
                    Change status
                  </Button>
                )}
              {can('payouts.record') &&
                (order.allowedCommissionStatuses.length > 0 || canForce) && (
                  <Button onClick={() => setDialog('commission')}>Update commission</Button>
                )}
            </div>
          )}

          {order.openExceptions > 0 && can('exceptions.view') && (
            <Link
              href={`/exceptions?orderId=${order.id}`}
              className="flex items-center justify-between gap-2 rounded-xl border border-warning/25 bg-warning-wash px-3.5 py-2.5 text-sm font-medium text-warning transition-opacity hover:opacity-90"
            >
              <span className="flex items-center gap-2">
                <CircleAlert className="size-4 shrink-0" aria-hidden />
                <span>{plural(order.openExceptions, 'open problem')} on this order</span>
              </span>
              <ArrowUpRight className="size-4 shrink-0" aria-hidden />
            </Link>
          )}

          <div className="rounded-2xl border bg-surface/60 p-4 backdrop-blur-xs">
            <Facts
              items={[
                ['Sold', formatDate(order.saleDate)],
                ['Installed', formatDate(order.installDate)],
                ['Products', order.products.map((product) => product.name).join(', ') || null],
                ['Provider', humanize(order.provider)],
                ['Order #', order.orderNumber],
                ['Account #', order.accountNumber],
                ['Agent', order.agent.name],
                ['Source', order.source.name],
                [
                  'Area',
                  order.address &&
                    [order.address.city, order.address.province, order.address.postalCode]
                      .filter(Boolean)
                      .join(', '),
                ],
              ]}
            />
          </div>

          <section className="grid gap-2.5" aria-label="Recent activity">
            <h3 className="text-sm font-semibold">Recent history</h3>
            {timelineQuery.error ? (
              <ErrorNotice
                error={timelineQuery.error}
                onRetry={() => void timelineQuery.refetch()}
              />
            ) : timelineQuery.isPending ? (
              <Loading label="Loading history" />
            ) : !timelineQuery.data || timelineQuery.data.items.length === 0 ? (
              <p className="text-sm text-muted">No recorded history yet.</p>
            ) : (
              <ol className="grid gap-2">
                {timelineQuery.data.items.slice(0, 6).map((entry) => (
                  <li
                    key={entry.id}
                    className="grid gap-0.5 rounded-xl border bg-surface/55 px-3.5 py-2.5 text-sm"
                  >
                    <p className="font-medium">
                      {describeHistoryEntry(entry)}{' '}
                      {entry.forced && <Tag tone="warning">Forced</Tag>}
                    </p>
                    {(entry.amountCents !== null || entry.reference) && (
                      <p className="text-xs text-muted">
                        {[
                          entry.amountCents !== null && formatMoney(entry.amountCents),
                          entry.reference && `ref ${entry.reference}`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {entry.text && <p className="text-xs text-muted">{entry.text}</p>}
                    <p className="text-xs text-muted">
                      {formatTime(entry.at)} · {entry.actor}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <TransitionDialog
            order={order}
            open={dialog === 'service'}
            onClose={() => setDialog(null)}
          />
          <PayoutDialog
            order={order}
            open={dialog === 'commission'}
            onClose={() => setDialog(null)}
          />
        </div>
      )}
    </Drawer>
  );
}
