import type { Metadata } from 'next';
import { PricingPlansPage } from '@/features/website';

export const metadata: Metadata = { title: 'Pricing plans' };

export default function Page() {
  return <PricingPlansPage />;
}
