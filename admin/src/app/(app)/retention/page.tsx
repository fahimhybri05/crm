import type { Metadata } from 'next';
import { RetentionPage } from '@/features/retention';

export const metadata: Metadata = { title: 'Data retention' };

export default function Page() {
  return <RetentionPage />;
}
