import { PAGE_SLUG_PATTERN, type api, type ResponseOf } from '@crm/contracts';
import { serverApiUrl } from './config';

export type Site = ResponseOf<typeof api.publicSite.site>;
export type Page = ResponseOf<typeof api.publicPages.get>;
export type Plan = Site['plans'][number];

/** Every cached CRM read carries this tag, so one refresh request clears them all. */
export const CMS_TAG = 'cms';
/** Without a refresh request, cached content is at most this old. */
const MAX_AGE_SECONDS = 60;

async function read<T>(path: string): Promise<T | null> {
  const response = await fetch(`${serverApiUrl}${path}`, {
    headers: { accept: 'application/json' },
    next: { revalidate: MAX_AGE_SECONDS, tags: [CMS_TAG] },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`The CRM answered ${response.status} for ${path}`);
  return (await response.json()) as T;
}

export async function getSite(): Promise<Site> {
  const site = await read<Site>('/public/site');
  if (!site) throw new Error('The CRM has no public site endpoint');
  return site;
}

export const getPage = (slug: string): Promise<Page | null> =>
  PAGE_SLUG_PATTERN.test(slug) && slug.length <= 80
    ? read<Page>(`/public/pages/${slug}`)
    : Promise.resolve(null);

export { pagePath } from '@crm/contracts';

/** The name the site shows: the brand name, else the legal name. */
export const siteName = (site: Site): string =>
  site.settings.brandName ?? site.settings.legalName ?? site.settings.dealerLabel;
