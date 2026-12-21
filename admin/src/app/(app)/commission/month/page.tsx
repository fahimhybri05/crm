import type { Metadata } from 'next';
import { CommissionMonthPage } from '@/features/commission-month';

export const metadata: Metadata = { title: 'Commission month' };

export default function Page() {
  return <CommissionMonthPage />;
}
