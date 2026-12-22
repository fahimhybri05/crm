import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { PageView } from '@/components/page-view';
import { getPage, getSite } from '@/lib/api';
import { pageMetadata } from '@/lib/metadata';

interface Props {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await getPage((await params).slug);
  return page ? pageMetadata(page) : {};
}

export default async function WebsitePage({ params }: Props) {
  const { slug } = await params;
  // The front page has one address.
  if (slug === 'home') permanentRedirect('/');
  const [page, site] = await Promise.all([getPage(slug), getSite()]);
  if (!page) notFound();
  return <PageView page={page} site={site} />;
}
