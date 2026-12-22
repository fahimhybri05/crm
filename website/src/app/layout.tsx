import type { Metadata, Viewport } from 'next';
import type { CSSProperties, ReactNode } from 'react';
import { Footer } from '@/components/footer';
import { Header } from '@/components/header';
import { getSite, siteName } from '@/lib/api';
import { siteUrl } from '@/lib/config';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const site = await getSite();
  const name = siteName(site);
  return {
    metadataBase: new URL(siteUrl),
    title: { default: name, template: `%s | ${name}` },
    icons: site.settings.faviconUrl ? [{ url: site.settings.faviconUrl }] : undefined,
    openGraph: { siteName: name, locale: 'en_CA', type: 'website' },
  };
}

// Pages render on request from cached CRM reads (src/lib/api.ts), so a build never needs the CRM
// running and a published change shows without a rebuild.
export const dynamic = 'force-dynamic';

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const site = await getSite();
  const colours = {
    '--brand': site.settings.colours.primary,
    '--accent': site.settings.colours.accent,
  } as CSSProperties;
  return (
    <html lang="en-CA" style={colours}>
      <body className="flex min-h-dvh flex-col">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-white focus:px-4 focus:py-2"
        >
          Skip to content
        </a>
        <Header site={site} />
        <main id="main" className="flex-1">
          {children}
        </main>
        <Footer site={site} />
      </body>
    </html>
  );
}
