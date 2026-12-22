import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageView } from '@/components/page-view';
import { getPage, getSite } from '@/lib/api';
import { pageMetadata } from '@/lib/metadata';

export async function generateMetadata(): Promise<Metadata> {
  const page = await getPage('home');
  return page ? pageMetadata(page) : {};
}

export default async function HomePage() {
  const [page, site] = await Promise.all([getPage('home'), getSite()]);
  if (!page) notFound();
  return <PageView page={page} site={site} />;
}
