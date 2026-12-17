import type { Metadata } from 'next';
import { ImportPage } from '@/features/import';

export const metadata: Metadata = { title: 'Import' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ImportPage id={(await params).id} />;
}
