import type { Metadata } from 'next';
import { CmsPageEditorPage } from '@/features/cms-pages';

export const metadata: Metadata = { title: 'Website page' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <CmsPageEditorPage id={(await params).id} />;
}
