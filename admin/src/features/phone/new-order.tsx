'use client';

import { api } from '@crm/contracts';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useAction } from '@/lib/api';
import { useSession } from '@/lib/session';
import { OrderForm } from '../new-order';
import { PhoneHeader } from './shell';

/** The CRM's order form on the phone; an agent's login always sells as that agent. */
export function NewOrderScreen() {
  const router = useRouter();
  const { today } = useSession();
  const create = useAction(api.orders.create, ['orders', 'customers', 'exceptions'], (order) => {
    toast.success('Order created');
    router.push(`/m/orders/${order.id}`);
  });
  return (
    <>
      <PhoneHeader title="New order" />
      <OrderForm
        defaults={{
          status: 'booked',
          saleDate: today,
          lines: [{ productId: '', quantity: 1 }],
          customer: { type: 'person' },
        }}
        submitLabel="Create order"
        action={create}
        onSubmit={(body, onError) => create.mutate({ request: { body } }, { onError })}
      />
    </>
  );
}
