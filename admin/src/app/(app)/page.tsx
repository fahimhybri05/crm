import { redirect } from 'next/navigation';
import { Dashboard } from '@/features/dashboard';
import { readSession } from '@/lib/server-session';

export default async function HomePage() {
  const session = await readSession();
  if (!session?.permissions.includes('reports.view')) redirect('/orders');
  return <Dashboard />;
}
