import type { Metadata } from 'next';
import { LeadPage } from '@/features/leads';

export const metadata: Metadata = { title: 'Lead' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <LeadPage id={(await params).id} />;
}
