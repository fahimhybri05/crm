import type { Metadata } from 'next';
import { ExceptionsPage } from '@/features/exceptions';

export const metadata: Metadata = { title: 'Exceptions' };

export default function Page() {
  return <ExceptionsPage />;
}
