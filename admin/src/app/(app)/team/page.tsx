import type { Metadata } from 'next';
import { TeamPage } from '@/features/team';

export const metadata: Metadata = { title: 'Agents and sources' };

export default function Page() {
  return <TeamPage />;
}
