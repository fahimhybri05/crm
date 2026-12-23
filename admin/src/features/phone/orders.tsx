'use client';

import { api } from '@crm/contracts';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Empty, ErrorNotice, Loading } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/field';
import { useInfiniteApi } from '@/lib/api';
import { useDebouncedValue } from '@/lib/use-debounce';
import { PhoneHeader } from './shell';
import { OrderRow } from './today';

const PAGE = 30;

/** The agent's own orders, newest sale first; the API limits them to what the login may see. */
export function OrdersScreen() {
  const [typed, setTyped] = useState('');
  const search = useDebouncedValue(typed.trim(), 300);
  const orders = useInfiniteApi(api.orders.list, {
    query: { limit: PAGE, sort: '-saleDate', ...(search.length >= 2 && { search }) },
  });
  const items = orders.data?.items ?? [];
  return (
    <>
      <PhoneHeader title="Orders" />
      <TextField
        label="Search"
        type="search"
        enterKeyHint="search"
        placeholder="Name, account or order number"
        hint={typed.trim().length === 1 ? 'Type at least 2 characters.' : undefined}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
      {orders.isPending ? (
        <Loading label="Reading your orders" />
      ) : orders.error ? (
        <ErrorNotice error={orders.error} onRetry={() => void orders.refetch()} />
      ) : items.length === 0 ? (
        <Empty
          title={search.length >= 2 ? 'No order matches' : 'No orders yet'}
          description={
            search.length >= 2 ? 'Check the spelling, or search by account number.' : undefined
          }
          size="compact"
        />
      ) : (
        <ol className="grid gap-2" aria-busy={orders.isFetching}>
          {items.map((order) => (
            <li key={order.id}>
              <OrderRow order={order} date={order.installDate} />
            </li>
          ))}
        </ol>
      )}
      {orders.hasNextPage && (
        <Button
          className="h-11 w-full"
          pending={orders.isFetchingNextPage}
          onClick={() => void orders.fetchNextPage()}
        >
          Show more
        </Button>
      )}
    </>
  );
}
