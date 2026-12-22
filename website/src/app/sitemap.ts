import type { MetadataRoute } from 'next';
import { getSite, pagePath } from '@/lib/api';
import { siteUrl } from '@/lib/config';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = await getSite();
  const pages: MetadataRoute.Sitemap = site.pages.map((page) => ({
    url: `${siteUrl}${pagePath(page.slug)}`,
    lastModified: page.updatedAt,
    priority: page.slug === 'home' ? 1 : 0.7,
  }));
  // The order status page is for customers who already have an order, so it is not listed.
  if (site.settings.recruitment.enabled) {
    pages.push({ url: `${siteUrl}/become-an-agent`, priority: 0.5 });
  }
  return pages;
}
