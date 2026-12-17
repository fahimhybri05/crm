import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Shell } from '@/components/shell';
import { readSession } from '@/lib/server-session';
import { SessionProvider } from '@/lib/session';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await readSession();
  if (!session || session.next) redirect('/sign-in');
  return (
    <SessionProvider
      session={session}
      timeZone={process.env.BUSINESS_TIMEZONE || 'America/Vancouver'}
    >
      <Shell>{children}</Shell>
    </SessionProvider>
  );
}
