import { z } from 'zod';
import { id, idParams, page, pageQuery, text, version } from './common.js';
import { endpoint } from './endpoint.js';
import { optionalText, planCategory, webUrl } from './website.js';

const tag = 'website';

/** A link on the website: a page path (/internet), a place on the page (#lead-form) or a web address. */
export const linkTarget = z
  .string()
  .trim()
  .max(500)
  .regex(
    // "//host" is another website to a browser, so a page path may not start with two slashes.
    /^(\/(?!\/)[a-z0-9\-/]*(#[a-z0-9-]+)?|#[a-z0-9-]+|https?:\/\/\S+)$/,
    'Use a page path such as /internet, a place such as #lead-form, or a web address',
  );

/** A page address without its slash: lowercase words joined by single hyphens. */
export const PAGE_SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The website path of a page: the page "home" is the front page. */
export const pagePath = (slug: string): string => (slug === 'home' ? '/' : `/${slug}`);

export const pageSlug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(PAGE_SLUG_PATTERN, 'Lowercase letters, digits and single hyphens, such as tv-plans')
  .max(80)
  .describe('The page path without the slash; "home" is the front page');

/** Paths the website serves itself, so no CMS page may take them. */
export const RESERVED_PAGE_SLUGS = ['order-status', 'become-an-agent', 'api', 'sitemap', 'robots'];

const editablePageSlug = pageSlug.refine(
  (slug) => !RESERVED_PAGE_SLUGS.includes(slug),
  'The website uses this path for its own page; choose another',
);

const heading = text(200);
const intro = optionalText(1000);
const items = <T extends z.ZodType>(item: T, max: number) => z.array(item).min(1).max(max);

/** The kinds of block a page is built from (spec §4.1). */
export const pageBlock = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hero'),
    headline: heading,
    subheadline: intro,
    highlights: z.array(text(80)).max(6).default([]).describe('Short points under the headline'),
    ctaLabel: text(50).default('Check availability'),
    imageUrl: webUrl.nullable().default(null),
    addressForm: z
      .boolean()
      .default(true)
      .describe('Start the lead form with the address, in the hero'),
  }),
  z.object({
    type: z.literal('plans'),
    heading,
    intro,
    categories: z.array(planCategory).min(1).max(7),
    limit: z.int().min(1).max(24).default(6),
  }),
  z.object({
    type: z.literal('services'),
    heading,
    intro,
    items: items(
      z.object({
        title: text(100),
        text: text(500),
        href: linkTarget.nullable().default(null),
        linkLabel: optionalText(50),
      }),
      8,
    ),
  }),
  z.object({
    type: z.literal('features'),
    heading,
    intro,
    items: items(z.object({ title: text(100), text: text(500) }), 12),
  }),
  z.object({
    type: z.literal('steps'),
    heading,
    intro,
    items: items(z.object({ title: text(100), text: text(500) }), 6),
  }),
  z.object({
    type: z.literal('faq'),
    heading,
    items: items(z.object({ question: text(300), answer: text(3000) }), 40),
  }),
  z.object({
    type: z.literal('testimonials'),
    heading,
    items: items(z.object({ quote: text(600), name: text(100), place: optionalText(100) }), 12),
  }),
  z.object({
    type: z.literal('richText'),
    heading: optionalText(200),
    body: text(20_000).describe(
      'Paragraphs separated by a blank line. "## " starts a heading and "- " a list item',
    ),
  }),
  z.object({
    type: z.literal('leadForm'),
    heading,
    intro,
    serviceInterest: optionalText(50).describe('A service code chosen in advance'),
  }),
  z.object({
    type: z.literal('cta'),
    headline: heading,
    text: intro,
    ctaLabel: text(50),
    href: linkTarget,
  }),
]);
export type PageBlock = z.output<typeof pageBlock>;
export type PageBlockInput = z.input<typeof pageBlock>;
export const PAGE_BLOCK_TYPES = pageBlock.options.map((option) => option.shape.type.value);

/** A page as the editor saves it: the whole page each time. */
export const pageBody = z.object({
  slug: editablePageSlug,
  // 191: the longest text a MySQL column of this kind holds.
  title: text(191),
  navLabel: optionalText(50).describe('Shown in the website menu when set'),
  navOrder: z.int().min(0).max(1000).default(0),
  published: z.boolean().default(false),
  seoTitle: optionalText(191).describe('The browser title; the page title when empty'),
  metaDescription: optionalText(320),
  ogImageUrl: webUrl.nullable().default(null),
  canonicalUrl: webUrl.nullable().default(null),
  blocks: z.array(pageBlock).max(40),
});
export type PageBody = z.input<typeof pageBody>;

/** A save replaces the page, so whether it is published and its menu place are always sent. */
export const pageSaveBody = pageBody.extend({
  navOrder: z.int().min(0).max(1000),
  published: z.boolean(),
});

const pageSummary = z.object({
  id,
  version,
  slug: z.string(),
  title: z.string(),
  navLabel: z.string().nullable(),
  navOrder: z.int(),
  published: z.boolean(),
  blockCount: z.int(),
  updatedAt: z.iso.datetime(),
});

const cmsPage = pageSummary.extend({
  droppedBlocks: z
    .int()
    .describe(
      'Saved blocks this release no longer reads. They stay in the revisions; a save drops them',
    ),
  seoTitle: z.string().nullable(),
  metaDescription: z.string().nullable(),
  ogImageUrl: z.string().nullable(),
  canonicalUrl: z.string().nullable(),
  blocks: z.array(pageBlock),
});

const revision = z.object({
  version: z.int(),
  createdAt: z.iso.datetime(),
  createdBy: z.object({ id, name: z.string() }),
});

export const cmsPages = {
  list: endpoint({
    method: 'GET',
    path: '/cms-pages',
    tag,
    summary: 'List the website pages',
    notes: ['Sorted by menu order, then title. Unpublished pages are listed too.'],
    permission: 'cms.manage',
    response: z.object({
      items: z.array(pageSummary),
      missingStarterPages: z
        .array(z.string())
        .describe('Slugs of starter pages not created yet; POST /cms-pages/starter adds them'),
    }),
  }),
  get: endpoint({
    method: 'GET',
    path: '/cms-pages/:id',
    tag,
    summary: 'Read a website page',
    permission: 'cms.manage',
    params: idParams,
    response: cmsPage,
    errors: ['not_found'],
  }),
  create: endpoint({
    method: 'POST',
    path: '/cms-pages',
    tag,
    summary: 'Add a website page',
    permission: 'cms.manage',
    body: pageBody,
    status: 201,
    response: cmsPage,
    errors: ['already_exists'],
  }),
  save: endpoint({
    method: 'PUT',
    path: '/cms-pages/:id',
    tag,
    summary: 'Save a website page',
    notes: [
      'Send the whole page: the body replaces it. Each save keeps a revision.',
      'The website shows the change within a minute, or at once when WEBSITE_REVALIDATE_URL is set.',
    ],
    permission: 'cms.manage',
    params: idParams,
    ifMatch: true,
    body: pageSaveBody,
    response: cmsPage,
    errors: ['not_found', 'already_exists'],
  }),
  revisions: endpoint({
    method: 'GET',
    path: '/cms-pages/:id/revisions',
    tag,
    summary: 'List the saved revisions of a page, newest first',
    permission: 'cms.manage',
    params: idParams,
    query: pageQuery,
    response: page(revision),
    errors: ['not_found'],
  }),
  revision: endpoint({
    method: 'GET',
    path: '/cms-pages/:id/revisions/:version',
    tag,
    summary: 'Read one saved revision of a page',
    notes: ['To go back to it, save its content with PUT /cms-pages/:id.'],
    permission: 'cms.manage',
    params: z.object({ id, version: z.coerce.number().int().min(1) }),
    response: revision.extend({ content: pageBody }),
    errors: ['not_found'],
  }),
  addStarter: endpoint({
    method: 'POST',
    path: '/cms-pages/starter',
    tag,
    summary: 'Add the starter pages that do not exist yet',
    notes: [
      'Adds Home, the service pages, About, Contact, FAQ, Privacy and Terms with starting text, unpublished. Pages that exist are left alone.',
    ],
    permission: 'cms.manage',
    status: 201,
    response: z.object({ created: z.array(z.string()) }),
  }),
};

/** A page as the website shows it. */
export const publicPage = z.object({
  slug: z.string(),
  title: z.string(),
  seoTitle: z.string().nullable(),
  metaDescription: z.string().nullable(),
  ogImageUrl: z.string().nullable(),
  canonicalUrl: z.string().nullable(),
  blocks: z.array(pageBlock),
  updatedAt: z.iso.datetime(),
});

export const publicPages = {
  get: endpoint({
    method: 'GET',
    path: '/public/pages/:slug',
    tag,
    summary: 'A published website page',
    notes: ['No sign-in. An unpublished or unknown page answers not_found.'],
    access: 'public',
    params: z.object({ slug: pageSlug }),
    response: publicPage,
    errors: ['not_found'],
  }),
};
