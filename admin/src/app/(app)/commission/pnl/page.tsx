import type { Metadata } from 'next';
import { DealerPnlPage } from '@/features/dealer-pnl';

export const metadata: Metadata = { title: 'Dealer P&L' };

export default function Page() {
  return <DealerPnlPage />;
}
