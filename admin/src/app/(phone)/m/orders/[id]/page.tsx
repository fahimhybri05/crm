import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { OrderScreen } from '@/features/phone/order';
import { readSession } from '@/lib/server-session';

export const metadata: Metadata = { title: 'Order' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const session = await readSession();
  if (!session?.permissions.includes('orders.view')) redirect('/m');
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  return <OrderScreen id={id.data} />;
}
