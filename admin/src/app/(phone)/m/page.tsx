import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { TodayScreen } from '@/features/phone/today';
import { readSession } from '@/lib/server-session';

export const metadata: Metadata = { title: 'Installs' };

export default async function Page() {
  const session = await readSession();
  if (!session?.permissions.includes('orders.view')) {
    // The app opens here; a login that cannot see orders goes to its pay, or to the full CRM.
    const canSeePay = session?.agentId && session.permissions.includes('commission.view_own');
    redirect(canSeePay ? '/m/pay' : '/');
  }
  return <TodayScreen />;
}
