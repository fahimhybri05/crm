'use client';

import { api } from '@crm/contracts';
import { isMasked } from '@crm/domain';
import { Eye, Mail, Phone } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { LineStatus } from '@/components/line-status';
import { Button } from '@/components/ui/button';
import { Empty, ErrorNotice, Loading } from '@/components/ui/feedback';
import { ApiProblem, useAction, useApi } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useSession } from '@/lib/session';
import { NoteForm } from '../order';
import { PhoneHeader } from './shell';

const isShownInFull = (value: string | null): value is string => value !== null && !isMasked(value);

export function OrderScreen({ id }: { id: string }) {
  const { can } = useSession();
  const order = useApi(api.orders.get, { params: { id } });
  // Full contact details are read on request, audited, and kept only in memory for this page.
  const reveal = useAction(api.customers.reveal, []);
  if (order.isPending) return <Loading label="Reading the order" />;
  if (order.error instanceof ApiProblem && order.error.problem.code === 'not_found') {
    return (
      <Empty
        title="Order not found"
        description="It was deleted, or it is not one of the orders this login can see."
        size="compact"
      />
    );
  }
  if (order.error) {
    return <ErrorNotice error={order.error} onRetry={() => void order.refetch()} />;
  }
  const { data } = order;
  const phone = reveal.data ? reveal.data.phone : data.contact.phone;
  const email = reveal.data ? reveal.data.email : data.contact.email;
  const masked = [phone, email].some((value) => value !== null && isMasked(value));
  const area = [data.address?.city, data.address?.province].filter(Boolean).join(', ');
  return (
    <>
      <PhoneHeader
        title={data.customer.name}
        about={data.accountNumber ?? data.orderNumber ?? 'No account number'}
      />
      <LineStatus
        service={data.serviceStatus}
        commission={data.commissionStatus}
        label={data.status.name}
      />
      {masked && can('customers.unmask') && (
        <>
          <Button
            className="h-12"
            pending={reveal.isPending}
            onClick={() => reveal.mutate({ request: { params: { id: data.customer.id } } })}
          >
            <Eye aria-hidden />
            Show contact details
          </Button>
          <ErrorNotice error={reveal.error} />
        </>
      )}
      {(isShownInFull(phone) || isShownInFull(email)) && (
        <div className="grid grid-cols-2 gap-2">
          {isShownInFull(phone) && (
            <Button asChild className="h-12">
              <a href={`tel:${phone}`}>
                <Phone aria-hidden />
                Call
              </a>
            </Button>
          )}
          {isShownInFull(email) && (
            <Button asChild className="h-12">
              <a href={`mailto:${email}`}>
                <Mail aria-hidden />
                Email
              </a>
            </Button>
          )}
        </div>
      )}
      <dl className="glass-panel grid gap-3 rounded-2xl border p-4">
        <Fact term="Install">{formatDate(data.installDate)}</Fact>
        <Fact term="Sold">{formatDate(data.saleDate)}</Fact>
        <Fact term="Products">
          {data.products.map((product) => product.name).join(', ') || '—'}
        </Fact>
        <Fact term="Phone">{phone ?? '—'}</Fact>
        <Fact term="Email">{email ?? '—'}</Fact>
        <Fact term="Area">{area || '—'}</Fact>
        {data.orderNumber && <Fact term="Order number">{data.orderNumber}</Fact>}
      </dl>
      <NoteForm orderId={data.id} label="Add a note" submit="Add note" />
      <Link href={`/orders/${data.id}`} className="text-sm font-semibold text-primary">
        Open the full order, with its history
      </Link>
    </>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-3">
      <dt className="text-muted">{term}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}
