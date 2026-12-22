import type { Metadata } from 'next';
import { DeletedOrdersPage } from '@/features/deleted-orders';

export const metadata: Metadata = { title: 'Deleted orders' };

export default function Page() {
  return <DeletedOrdersPage />;
}
