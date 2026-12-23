import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { readSession } from '@/lib/server-session';
import { SignIn } from './sign-in';

export const metadata: Metadata = { title: 'Sign in' };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ to?: string | string[] }>;
}) {
  const { to } = await searchParams;
  // Only a known name is read, never a path, so the link cannot send anyone to another site.
  const home = to === 'phone' ? '/m' : '/';
  const session = await readSession();
  if (session && !session.next) redirect(home);
  return <SignIn initialStep={session?.next ?? 'credentials'} home={home} />;
}
