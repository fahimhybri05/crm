import type { Metadata } from 'next';
import { CmsPagesPage } from '@/features/cms-pages';

export const metadata: Metadata = { title: 'Website pages' };

export default function Page() {
  return <CmsPagesPage />;
}
