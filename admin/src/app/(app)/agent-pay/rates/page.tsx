import type { Metadata } from 'next';
import { RateCardsPage } from '@/features/rate-cards';

export const metadata: Metadata = { title: 'Rate cards' };

export default function Page() {
  return <RateCardsPage />;
}
