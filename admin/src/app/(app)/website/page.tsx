import type { Metadata } from 'next';
import { WebsiteSettingsPage } from '@/features/website';

export const metadata: Metadata = { title: 'Website settings' };

export default function Page() {
  return <WebsiteSettingsPage />;
}
