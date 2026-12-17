import type { Metadata } from 'next';
import { NewOrderPage } from '@/features/new-order';

export const metadata: Metadata = { title: 'New order' };

export default function Page() {
  return <NewOrderPage />;
}
