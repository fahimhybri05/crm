import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { OrdersScreen } from '@/features/phone/orders';
import { readSession } from '@/lib/server-session';

export const metadata: Metadata = { title: 'Orders' };

export default async function Page() {
  const session = await readSession();
  if (!session?.permissions.includes('orders.view')) redirect('/m');
  return <OrdersScreen />;
}
