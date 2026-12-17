import type { Metadata } from 'next';
import { RulesPage } from '@/features/rules';

export const metadata: Metadata = { title: 'Business rules' };

export default function Page() {
  return <RulesPage />;
}
