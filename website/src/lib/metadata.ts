import type { Metadata } from 'next';
import { pagePath, type Page } from './api';

export function pageMetadata(page: Page): Metadata {
  const title = page.seoTitle ?? page.title;
  return {
    title: page.slug === 'home' ? { absolute: title } : title,
    description: page.metaDescription ?? undefined,
    alternates: { canonical: page.canonicalUrl ?? pagePath(page.slug) },
    openGraph: {
      title,
      description: page.metaDescription ?? undefined,
      url: pagePath(page.slug),
      images: page.ogImageUrl ? [{ url: page.ogImageUrl }] : undefined,
    },
  };
}
