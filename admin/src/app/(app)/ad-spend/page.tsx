import type { Metadata } from 'next';
import { AdSpendPage } from '@/features/ad-spend';

export const metadata: Metadata = { title: 'Ad spend' };

export default function Page() {
  return <AdSpendPage />;
}
