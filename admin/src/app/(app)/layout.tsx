import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Shell } from '@/components/shell';
import { businessTimeZone, readSession } from '@/lib/server-session';
import { SessionProvider } from '@/lib/session';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await readSession();
  if (!session || session.next) redirect('/sign-in');
  return (
    <SessionProvider session={session} timeZone={businessTimeZone()}>
      <Shell>{children}</Shell>
    </SessionProvider>
  );
}
