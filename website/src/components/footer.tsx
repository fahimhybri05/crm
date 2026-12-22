import Link from 'next/link';
import { pagePath, siteName, type Site } from '@/lib/api';
import { telHref } from '@/lib/format';

export function Footer({ site }: { site: Site }) {
  const { settings } = site;
  const name = siteName(site);
  const year = new Date().getFullYear();
  return (
    <footer className="mt-24 bg-ink text-white/80">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <p className="font-display text-2xl font-extrabold text-white">{name}</p>
          {settings.dealerLabel !== name && (
            <p className="mt-1 font-semibold text-accent">{settings.dealerLabel}</p>
          )}
          {settings.tagline && <p className="mt-4 max-w-sm">{settings.tagline}</p>}
          {settings.serviceProvinces.length > 0 && (
            <p className="mt-4 text-sm">Serving {listJoin(settings.serviceProvinces)}.</p>
          )}
        </div>
        <nav aria-label="Pages">
          <h2 className="font-display text-base font-bold text-white">Pages</h2>
          <ul className="mt-3 space-y-2">
            {site.pages.map((page) => (
              <li key={page.slug}>
                <Link className="hover:text-white" href={pagePath(page.slug)}>
                  {page.navLabel ?? page.title}
                </Link>
              </li>
            ))}
            {settings.statusLookup.enabled && (
              <li>
                <Link className="hover:text-white" href="/order-status">
                  Check your order
                </Link>
              </li>
            )}
            {settings.recruitment.enabled && (
              <li>
                <Link className="hover:text-white" href="/become-an-agent">
                  Become an agent
                </Link>
              </li>
            )}
          </ul>
        </nav>
        <div>
          <h2 className="font-display text-base font-bold text-white">Contact</h2>
          <address className="mt-3 space-y-2 not-italic">
            {settings.phone && (
              <p>
                <a className="hover:text-white" href={telHref(settings.phone)}>
                  {settings.phone}
                </a>
              </p>
            )}
            {settings.email && (
              <p>
                <a className="hover:text-white" href={`mailto:${settings.email}`}>
                  {settings.email}
                </a>
              </p>
            )}
            {settings.address && <p className="whitespace-pre-line">{settings.address}</p>}
            {settings.hours && <p className="whitespace-pre-line text-sm">{settings.hours}</p>}
          </address>
          {settings.socialLinks.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-4">
              {settings.socialLinks.map((link) => (
                <li key={link.url}>
                  <a className="font-semibold hover:text-white" href={link.url} rel="noopener">
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto max-w-6xl space-y-3 px-5 py-6 text-sm text-white/60">
          {settings.footerText && <p className="whitespace-pre-line">{settings.footerText}</p>}
          {settings.disclaimer && <p className="whitespace-pre-line">{settings.disclaimer}</p>}
          <p>
            © {year} {settings.legalName ?? name}.
            {settings.dealerLabel !== (settings.legalName ?? name) && <> {settings.dealerLabel}.</>}
          </p>
        </div>
      </div>
    </footer>
  );
}

const PROVINCE_NAMES: Record<string, string> = {
  AB: 'Alberta',
  BC: 'British Columbia',
  MB: 'Manitoba',
  NB: 'New Brunswick',
  NL: 'Newfoundland and Labrador',
  NS: 'Nova Scotia',
  NT: 'Northwest Territories',
  NU: 'Nunavut',
  ON: 'Ontario',
  PE: 'Prince Edward Island',
  QC: 'Quebec',
  SK: 'Saskatchewan',
  YT: 'Yukon',
};

export const provinceName = (code: string): string => PROVINCE_NAMES[code] ?? code;

function listJoin(codes: readonly string[]): string {
  // In a sentence the territory takes "the": "We serve Alberta and the Northwest Territories".
  const names = codes.map((code) => (code === 'NT' ? 'the ' : '') + provinceName(code));
  return names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
