import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PayScreen } from '@/features/phone/pay';
import { readSession } from '@/lib/server-session';

export const metadata: Metadata = { title: 'Pay' };

export default async function Page() {
  const session = await readSession();
  if (!session?.permissions.includes('commission.view_own')) redirect('/m');
  return <PayScreen />;
}
