import Link from 'next/link';
import { pagePath, siteName, type Site } from '@/lib/api';
import { telHref } from '@/lib/format';

export function Header({ site }: { site: Site }) {
  const name = siteName(site);
  const menu = site.pages.filter((page) => page.navLabel && page.slug !== 'home');
  const { phone, logoUrl, dealerLabel } = site.settings;
  return (
    <header className="sticky top-0 z-40 border-b border-line/70 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-6 px-5 py-3">
        <Link href="/" className="flex shrink-0 items-center gap-3" aria-label={`${name}, home`}>
          {logoUrl ? <img src={logoUrl} alt="" className="h-9 w-auto" /> : null}
          <span className="leading-tight">
            <span className="block font-display text-lg font-extrabold tracking-tight">{name}</span>
            {dealerLabel !== name && (
              <span className="block text-xs font-semibold text-brand">{dealerLabel}</span>
            )}
          </span>
        </Link>
        {menu.length > 0 && (
          <nav aria-label="Main" className="hidden flex-1 lg:block">
            <ul className="flex flex-wrap gap-x-5 text-[0.95rem] font-semibold text-muted">
              {menu.map((page) => (
                <li key={page.slug}>
                  <Link className="hover:text-ink" href={pagePath(page.slug)}>
                    {page.navLabel}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <div className="ml-auto flex items-center gap-4">
          {phone && (
            <a href={telHref(phone)} className="hidden font-semibold sm:inline">
              {phone}
            </a>
          )}
          <a href="/#lead-form" className="btn px-5 py-2.5 text-sm">
            Check availability
          </a>
        </div>
      </div>
      {menu.length > 0 && (
        <nav aria-label="Main, small screens" className="border-t border-line/70 lg:hidden">
          <ul className="mx-auto flex max-w-6xl gap-5 overflow-x-auto px-5 py-2 text-sm font-semibold text-muted">
            {menu.map((page) => (
              <li key={page.slug} className="shrink-0">
                <Link href={pagePath(page.slug)}>{page.navLabel}</Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </header>
  );
}
