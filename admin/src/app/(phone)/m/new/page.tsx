import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { NewOrderScreen } from '@/features/phone/new-order';
import { readSession } from '@/lib/server-session';

export const metadata: Metadata = { title: 'New order' };

export default async function Page() {
  const session = await readSession();
  if (!session?.permissions.includes('orders.create')) redirect('/m');
  return <NewOrderScreen />;
}
