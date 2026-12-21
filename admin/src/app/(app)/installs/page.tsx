import type { Metadata } from 'next';
import { InstallsPage } from '@/features/installs';

export const metadata: Metadata = { title: 'Installs' };

export default function Page() {
  return <InstallsPage />;
}
