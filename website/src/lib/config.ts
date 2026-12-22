const trimSlash = (value: string) => value.replace(/\/+$/, '');

/** The API as this server reaches it, usually on the same machine. */
export const serverApiUrl = `${trimSlash(process.env.API_URL ?? 'http://127.0.0.1:4000')}/api/v1`;

/**
 * The API as the visitor's browser reaches it, for the lead form. It must list this website in
 * WEBSITE_ORIGIN, which sends the CORS headers.
 */
export function browserApiUrl(): string {
  const configured = process.env.WEBSITE_API_URL;
  if (configured) return trimSlash(configured);
  // In production the server's own address (127.0.0.1) means nothing to a visitor's browser.
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Set WEBSITE_API_URL to the API address that visitors reach');
  }
  return serverApiUrl;
}

/** This website's own address, for canonical links and the sitemap: the first WEBSITE_ORIGIN. */
export const siteUrl = trimSlash(
  (process.env.WEBSITE_ORIGIN ?? 'http://localhost:3001').split(',')[0]?.trim() ||
    'http://localhost:3001',
);

/** Shared with the API's worker: it proves a cache refresh request came from the CRM. */
export const revalidateSecret = process.env.WEBSITE_REVALIDATE_SECRET ?? null;
