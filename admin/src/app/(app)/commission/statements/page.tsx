import type { Metadata } from 'next';
import { StatementsPage } from '@/features/statements';

export const metadata: Metadata = { title: 'Commission statements' };

export default function Page() {
  return <StatementsPage />;
}
