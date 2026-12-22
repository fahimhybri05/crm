import { headers } from 'next/headers';
import type { Page, Site } from '@/lib/api';
import { Blocks } from './blocks';
import { LocalBusinessJsonLd } from './json-ld';

export async function PageView({ page, site }: { page: Page; site: Site }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <>
      {page.slug === 'home' && <LocalBusinessJsonLd site={site} nonce={nonce} />}
      {page.blocks[0]?.type !== 'hero' && (
        <div className="border-b border-line bg-paper">
          <h1 className="mx-auto max-w-6xl px-5 py-12 font-display text-4xl font-extrabold tracking-tight md:text-5xl">
            {page.title}
          </h1>
        </div>
      )}
      <Blocks blocks={page.blocks} site={site} />
    </>
  );
}
