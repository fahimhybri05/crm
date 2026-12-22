import {
  pageBody,
  pagePath,
  STARTER_PAGES,
  type api,
  type PageBlock,
  type ResponseOf,
} from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { Actor } from '../common/actor.js';
import { ApiError, invalid, isUniqueViolation } from '../common/api-error.js';
import { afterId, toPage } from '../common/paging.js';
import { audit, changes } from '../common/audit.js';
import { PRISMA } from '../common/tokens.js';
import { enqueue, OUTBOX_TOPICS } from '../outbox/outbox.js';

type Page = ResponseOf<typeof api.cmsPages.get>;
type PageSummary = ResponseOf<typeof api.cmsPages.list>['items'][number];
type PublicPage = ResponseOf<typeof api.publicPages.get>;
type Body = z.output<typeof pageBody>;
type Row = Prisma.CmsPageGetPayload<object>;

/**
 * Blocks as stored. They were checked on save; a block a later release no longer reads is left
 * out and counted, so the editor can warn before a save drops it for good.
 */
function storedBlocks(value: Prisma.JsonValue): { blocks: PageBlock[]; dropped: number } {
  if (!Array.isArray(value)) return { blocks: [], dropped: 0 };
  const blocks = value.flatMap((block) => {
    const parsed = pageBody.shape.blocks.element.safeParse(block);
    return parsed.success ? [parsed.data] : [];
  });
  return { blocks, dropped: value.length - blocks.length };
}

const summary = (page: Row): PageSummary => ({
  id: page.id,
  version: page.version,
  slug: page.slug,
  title: page.title,
  navLabel: page.navLabel,
  navOrder: page.navOrder,
  published: page.published,
  blockCount: Array.isArray(page.blocks) ? page.blocks.length : 0,
  updatedAt: page.updatedAt.toISOString(),
});

const view = (page: Row): Page => {
  const { blocks, dropped } = storedBlocks(page.blocks);
  return {
    ...summary(page),
    seoTitle: page.seoTitle,
    metaDescription: page.metaDescription,
    ogImageUrl: page.ogImageUrl,
    canonicalUrl: page.canonicalUrl,
    blocks,
    droppedBlocks: dropped,
  };
};

/** The columns a body writes. */
const columns = (body: Body) => ({
  slug: body.slug,
  title: body.title,
  navLabel: body.navLabel,
  navOrder: body.navOrder,
  published: body.published,
  seoTitle: body.seoTitle,
  metaDescription: body.metaDescription,
  ogImageUrl: body.ogImageUrl,
  canonicalUrl: body.canonicalUrl,
  blocks: body.blocks as unknown as Prisma.InputJsonValue,
});

/**
 * Website pages (spec §4.1). Every save writes the page and an append-only revision in one
 * transaction, and asks the website to refresh through the outbox.
 */
@Injectable()
export class CmsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async list(): Promise<ResponseOf<typeof api.cmsPages.list>> {
    const rows = await this.prisma.cmsPage.findMany({
      where: { deletedAt: null },
      orderBy: [{ navOrder: 'asc' }, { title: 'asc' }],
    });
    const slugs = new Set(rows.map((row) => row.slug));
    return {
      items: rows.map(summary),
      missingStarterPages: STARTER_PAGES.map((page) => page.slug).filter(
        (slug) => !slugs.has(slug),
      ),
    };
  }

  async get(id: string): Promise<Page> {
    const page = await this.prisma.cmsPage.findFirst({ where: { id, deletedAt: null } });
    if (!page) throw new ApiError('not_found');
    return view(page);
  }

  async create(body: Body, actor: Actor): Promise<Page> {
    return this.write(async (tx) => {
      const page = await tx.cmsPage.create({
        data: { ...columns(body), createdById: actor.userId },
      });
      await this.revise(tx, page, actor);
      await audit(tx, actor, 'cms_page.created', 'cms_page', page.id, {
        slug: page.slug,
        published: page.published,
      });
      await enqueue(tx, OUTBOX_TOPICS.websiteChanged, { paths: [pagePath(page.slug)] });
      return view(page);
    });
  }

  async save(id: string, body: Body, version: number, actor: Actor): Promise<Page> {
    return this.write(async (tx) => {
      const before = await tx.cmsPage.findFirst({ where: { id, deletedAt: null } });
      if (!before) throw new ApiError('not_found');
      if (before.version !== version) throw new ApiError('version_conflict');
      // The front page has one address, "/", which the website serves from the page "home".
      if (before.slug === 'home' && body.slug !== 'home') {
        throw invalid('slug', 'The front page keeps the address "home".');
      }
      const data = columns(body);
      const { count } = await tx.cmsPage.updateMany({
        where: { id, version, deletedAt: null },
        data: { ...data, version: { increment: 1 } },
      });
      if (count === 0) throw new ApiError('version_conflict');
      const page = await tx.cmsPage.findUniqueOrThrow({ where: { id } });
      await this.revise(tx, page, actor);
      // Blocks can be long: the audit says only that they changed; the revision holds them.
      await audit(tx, actor, 'cms_page.saved', 'cms_page', id, {
        ...changes(before, { ...data, blocks: undefined }),
        version: page.version,
        ...(JSON.stringify(before.blocks) !== JSON.stringify(page.blocks) && {
          blocks: { changed: true },
        }),
      });
      const paths = [...new Set([pagePath(before.slug), pagePath(page.slug)])];
      await enqueue(tx, OUTBOX_TOPICS.websiteChanged, { paths });
      return view(page);
    });
  }

  async revisions(
    id: string,
    query: { cursor?: string | undefined; limit: number },
  ): Promise<ResponseOf<typeof api.cmsPages.revisions>> {
    await this.get(id);
    // Revision ids are UUIDv7, so newest id first is newest version first.
    const rows = await this.prisma.cmsPageRevision.findMany({
      where: { pageId: id, ...afterId(query.cursor) },
      orderBy: { id: 'desc' },
      take: query.limit + 1,
      select: { id: true, version: true, createdAt: true, createdById: true },
    });
    const people = await this.people(rows.map((row) => row.createdById));
    return toPage(rows, query.limit, (row) => ({
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      createdBy: { id: row.createdById, name: people.get(row.createdById) ?? 'Unknown' },
    }));
  }

  async revision(id: string, version: number): Promise<ResponseOf<typeof api.cmsPages.revision>> {
    const row = await this.prisma.cmsPageRevision.findFirst({
      where: { pageId: id, version, page: { deletedAt: null } },
    });
    if (!row) throw new ApiError('not_found');
    const content = pageBody.safeParse(row.content);
    // A revision saved under rules a later release tightened cannot be restored as it is.
    if (!content.success)
      throw new ApiError('not_found', 'This revision no longer matches the page rules.');
    const people = await this.people([row.createdById]);
    return {
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      createdBy: { id: row.createdById, name: people.get(row.createdById) ?? 'Unknown' },
      content: content.data,
    };
  }

  /** Creates the starter pages whose slug is free, unpublished. */
  async addStarter(actor: Actor): Promise<{ created: string[] }> {
    return this.write(async (tx) => {
      const taken = new Set(
        (await tx.cmsPage.findMany({ select: { slug: true } })).map((page) => page.slug),
      );
      const created: string[] = [];
      for (const starter of STARTER_PAGES) {
        if (taken.has(starter.slug)) continue;
        const page = await tx.cmsPage.create({
          data: { ...columns(pageBody.parse(starter)), createdById: actor.userId },
        });
        await this.revise(tx, page, actor);
        created.push(page.slug);
      }
      if (created.length > 0) {
        await audit(tx, actor, 'cms_page.starter_added', 'cms_page', 'starter', { created });
      }
      return { created };
    });
  }

  async publicPage(slug: string): Promise<PublicPage> {
    const page = await this.prisma.cmsPage.findFirst({
      where: { slug, published: true, deletedAt: null },
    });
    if (!page) throw new ApiError('not_found');
    return {
      slug: page.slug,
      title: page.title,
      seoTitle: page.seoTitle,
      metaDescription: page.metaDescription,
      ogImageUrl: page.ogImageUrl,
      canonicalUrl: page.canonicalUrl,
      blocks: storedBlocks(page.blocks).blocks,
      updatedAt: page.updatedAt.toISOString(),
    };
  }

  /** Published pages, in menu order, for the website's menu and sitemap. */
  async publicLinks(): Promise<ResponseOf<typeof api.publicSite.site>['pages']> {
    const rows = await this.prisma.cmsPage.findMany({
      where: { published: true, deletedAt: null },
      orderBy: [{ navOrder: 'asc' }, { title: 'asc' }],
      select: { slug: true, title: true, navLabel: true, navOrder: true, updatedAt: true },
    });
    return rows.map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() }));
  }

  private async revise(tx: Prisma.TransactionClient, page: Row, actor: Actor): Promise<void> {
    await tx.cmsPageRevision.create({
      data: {
        pageId: page.id,
        version: page.version,
        content: {
          slug: page.slug,
          title: page.title,
          navLabel: page.navLabel,
          navOrder: page.navOrder,
          published: page.published,
          seoTitle: page.seoTitle,
          metaDescription: page.metaDescription,
          ogImageUrl: page.ogImageUrl,
          canonicalUrl: page.canonicalUrl,
          blocks: page.blocks ?? [],
        } as Prisma.InputJsonObject,
        createdById: actor.userId,
      },
    });
  }

  private async people(ids: string[]): Promise<Map<string, string>> {
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, displayName: true },
    });
    return new Map(users.map((user) => [user.id, user.displayName]));
  }

  /** Runs a write; a slug another page holds answers already_exists. */
  private write<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work).catch((error: unknown) => {
      throw isUniqueViolation(error)
        ? new ApiError('already_exists', 'Another page uses this address (slug).')
        : error;
    });
  }
}
