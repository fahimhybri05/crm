import type { Metadata, Viewport } from 'next';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { PhoneShell } from '@/features/phone/shell';
import { businessTimeZone, readSession } from '@/lib/server-session';
import { SessionProvider } from '@/lib/session';

export const metadata: Metadata = {
  appleWebApp: { capable: true, title: 'Sales CRM', statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#e5ecf6' },
    { media: '(prefers-color-scheme: dark)', color: '#090d16' },
  ],
};

/** The installable phone app (spec §15, M9c): the same session, permissions and API as the CRM. */
export default async function PhoneLayout({ children }: { children: ReactNode }) {
  const session = await readSession();
  if (!session || session.next) redirect('/sign-in?to=phone');
  return (
    <SessionProvider session={session} timeZone={businessTimeZone()}>
      <PhoneShell>{children}</PhoneShell>
    </SessionProvider>
  );
}
