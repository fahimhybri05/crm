import type { Metadata } from 'next';
import { AgentStatementPage } from '@/features/agent-statement';

export const metadata: Metadata = { title: 'Agent pay statement' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <AgentStatementPage id={(await params).id} />;
}
