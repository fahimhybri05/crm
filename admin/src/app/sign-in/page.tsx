import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { readSession } from '@/lib/server-session';
import { SignIn } from './sign-in';

export const metadata: Metadata = { title: 'Sign in' };

export default async function SignInPage() {
  const session = await readSession();
  if (session && !session.next) redirect('/');
  return <SignIn initialStep={session?.next ?? 'credentials'} />;
}
