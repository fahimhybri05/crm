import type { Metadata } from 'next';
import { OrderStatusesPage } from '@/features/order-statuses';

export const metadata: Metadata = { title: 'Order statuses' };

export default function Page() {
  return <OrderStatusesPage />;
}
