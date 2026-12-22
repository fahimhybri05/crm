import type { MetadataRoute } from 'next';
import { getSite, pagePath } from '@/lib/api';
import { siteUrl } from '@/lib/config';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = await getSite();
  return site.pages.map((page) => ({
    url: `${siteUrl}${pagePath(page.slug)}`,
    lastModified: page.updatedAt,
    priority: page.slug === 'home' ? 1 : 0.7,
  }));
}
