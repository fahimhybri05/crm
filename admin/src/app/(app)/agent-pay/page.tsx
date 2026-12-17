import type { Metadata } from 'next';
import { AgentPayPage } from '@/features/agent-pay';

export const metadata: Metadata = { title: 'Agent pay' };

export default function Page() {
  return <AgentPayPage />;
}
