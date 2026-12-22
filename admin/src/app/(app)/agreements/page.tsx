import type { Metadata } from 'next';
import { AgreementsPage } from '@/features/agreements';

export const metadata: Metadata = { title: 'Agreements' };

export default function Page() {
  return <AgreementsPage />;
}
