import type { Metadata } from 'next';
import { LeadStatusesPage } from '@/features/website';

export const metadata: Metadata = { title: 'Lead statuses' };

export default function Page() {
  return <LeadStatusesPage />;
}
