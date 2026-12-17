import type { Metadata } from 'next';
import { CommissionPage } from '@/features/commission';

export const metadata: Metadata = { title: 'Commission' };

export default function Page() {
  return <CommissionPage />;
}
