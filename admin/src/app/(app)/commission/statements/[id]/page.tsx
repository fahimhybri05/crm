import type { Metadata } from 'next';
import { StatementPage } from '@/features/statement';

export const metadata: Metadata = { title: 'Commission statement' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <StatementPage id={(await params).id} />;
}
