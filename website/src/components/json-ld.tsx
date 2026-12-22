import { siteName, type Site } from '@/lib/api';
import { siteUrl } from '@/lib/config';

/** LocalBusiness structured data from Website settings (spec §4.5). */
export function LocalBusinessJsonLd({ site, nonce }: { site: Site; nonce: string | undefined }) {
  const { settings } = site;
  const data = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: siteName(site),
    ...(settings.legalName && { legalName: settings.legalName }),
    url: siteUrl,
    ...(settings.phone && { telephone: settings.phone }),
    ...(settings.email && { email: settings.email }),
    ...(settings.address && { address: settings.address }),
    ...(settings.logoUrl && { logo: settings.logoUrl }),
    ...(settings.socialLinks.length > 0 && {
      sameAs: settings.socialLinks.map((link) => link.url),
    }),
    ...(settings.serviceProvinces.length > 0 && {
      areaServed: settings.serviceProvinces.map((code) => ({
        '@type': 'State',
        name: code,
        containedInPlace: { '@type': 'Country', name: 'Canada' },
      })),
    }),
  };
  // "<" is escaped so that no text from the settings can close the script element.
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return (
    <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: json }} />
  );
}
