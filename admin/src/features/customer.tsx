'use client';

import { api, type ResponseOf } from '@crm/contracts';
import { Eye, Pencil, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { DataTable } from '@/components/data-table';
import { Facts, Page, Panel } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, ErrorNotice, Loading } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { useAction, useApi } from '@/lib/api';
import { useSession } from '@/lib/session';
import { orderColumns } from './orders-table';

type Customer = ResponseOf<typeof api.customers.get>;

export function CustomerPage({ id }: { id: string }) {
  const router = useRouter();
  const { can } = useSession();
  const [isEditing, setEditing] = useState(false);
  const { data: customer, error, refetch } = useApi(api.customers.get, { params: { id } });
  const reveal = useAction(api.customers.reveal, []);
  if (error) {
    return (
      <Page title="Customer">
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      </Page>
    );
  }
  if (!customer) return <Loading />;
  const contact = reveal.data ?? customer;
  const canReveal = can('customers.unmask') && !reveal.data;
  return (
    <Page
      title={customer.name || 'No name'}
      about={customer.type === 'business' && 'Business customer'}
      back={{ href: '/customers', label: 'Customers' }}
      actions={
        <>
          {can('customers.edit') && (
            <Button onClick={() => setEditing(true)}>
              <Pencil aria-hidden />
              Edit customer
            </Button>
          )}
          {can('orders.create') && (
            <Button asChild variant="primary">
              <Link href={`/orders/new?customer=${customer.id}`}>
                <Plus aria-hidden />
                New order
              </Link>
            </Button>
          )}
        </>
      }
    >
      <Panel
        title="Contact details"
        actions={
          canReveal && (
            <Button
              variant="quiet"
              pending={reveal.isPending}
              onClick={() => reveal.mutate({ request: { params: { id } } })}
            >
              <Eye aria-hidden />
              Show in full
            </Button>
          )
        }
      >
        <Facts
          items={[
            ['Phone', contact.phone],
            ['Email', contact.email],
            ...(reveal.data?.addresses.map(
              (address, index) =>
                [index === 0 ? 'Address' : `Address ${index + 1}`, address.text] as const,
            ) ?? []),
          ]}
        />
        {canReveal && (
          <p className="mt-3 text-sm text-muted">
            The audit log records who opens the full details.
          </p>
        )}
        <ErrorNotice error={reveal.error} />
      </Panel>
      <Panel flush>
        <DataTable
          title="Orders"
          label="Orders of this customer"
          gridId="customer-orders"
          maxHeight="max-h-[28rem]"
          query={{
            data: { items: customer.orders },
            error: null,
            isPending: false,
            isPlaceholderData: false,
            refetch,
          }}
          columns={orderColumns}
          onRowClick={(order) => router.push(`/orders/${order.id}`)}
          empty={<Empty title="No orders" />}
        />
      </Panel>
      <Dialog title={`Edit ${customer.name}`} open={isEditing} onClose={() => setEditing(false)}>
        <EditCustomer
          customer={customer}
          onClose={() => {
            reveal.reset();
            setEditing(false);
          }}
        />
      </Dialog>
    </Page>
  );
}

function EditCustomer({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const save = useAction(api.customers.update, ['customers', 'orders'], () => {
    toast.success('Customer saved');
    onClose();
  });
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        // An empty contact field means "keep the hidden value", so it is not sent.
        const body = Object.fromEntries(
          [...form].flatMap(([name, value]) => (value === '' ? [] : [[name, String(value)]])),
        );
        save.mutate({
          request: { params: { id: customer.id }, body },
          version: customer.version,
        });
      }}
    >
      {customer.type === 'business' ? (
        <TextField
          label="Legal name"
          name="legalName"
          defaultValue={customer.legalName ?? ''}
          required
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="First name" name="firstName" defaultValue={customer.firstName ?? ''} />
          <TextField
            label="Last name"
            name="lastName"
            defaultValue={customer.lastName ?? ''}
            required
          />
        </div>
      )}
      <TextField
        label="New phone"
        name="phone"
        type="tel"
        hint={customer.phone ? `Leave empty to keep ${customer.phone}.` : undefined}
      />
      <TextField
        label="New email"
        name="email"
        type="email"
        hint={customer.email ? `Leave empty to keep ${customer.email}.` : undefined}
      />
      <ErrorNotice error={save.error} />
      <Button type="submit" variant="primary" pending={save.isPending}>
        Save changes
      </Button>
    </form>
  );
}
