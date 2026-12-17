import type { Metadata } from 'next';
import { AgentRatesPage } from '@/features/agent-rates';

export const metadata: Metadata = { title: 'Agent rates' };

export default function Page() {
  return <AgentRatesPage />;
}
