import { normalizeViewQuery, type api, type RequestOf, type ResponseOf } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { Inject, Injectable } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ApiError, invalid } from '../common/api-error.js';
import { PRISMA } from '../common/tokens.js';

type View = ResponseOf<typeof api.savedViews.create>;
type Page = View['page'];
const select = { id: true, version: true, page: true, name: true, query: true } as const;

/** Saved filters belong to one user; nobody else reads or changes them. */
@Injectable()
export class SavedViews {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async list(actor: Actor, page: Page): Promise<View[]> {
    const items = await this.prisma.savedView.findMany({
      where: { userId: actor.userId, page, deletedAt: null },
      orderBy: { name: 'asc' },
      select,
    });
    return items.map(toView);
  }

  create(actor: Actor, body: RequestOf<typeof api.savedViews.create>['body']): Promise<View> {
    return this.prisma.$transaction(async (tx) => {
      await requireFreeName(tx, actor.userId, body.page, body.name);
      const saved = await tx.savedView.create({
        data: { ...body, userId: actor.userId, createdById: actor.userId },
        select,
      });
      return toView(saved);
    });
  }

  update(
    actor: Actor,
    id: string,
    version: number,
    body: RequestOf<typeof api.savedViews.update>['body'],
  ): Promise<View> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.savedView.findFirst({
        where: { id, userId: actor.userId, deletedAt: null },
        select,
      });
      if (!current) throw new ApiError('not_found');
      const page = current.page as Page;
      const query = body.query === undefined ? undefined : normalizeViewQuery(page, body.query);
      if (query === null) {
        throw invalid('query', 'Only the filters, sort and layout of this page can be saved');
      }
      if (body.name && body.name !== current.name) {
        await requireFreeName(tx, actor.userId, page, body.name);
      }
      const { count } = await tx.savedView.updateMany({
        where: { id: current.id, version, deletedAt: null },
        data: {
          name: body.name,
          query,
          ...(body.removed && { deletedAt: new Date() }),
          version: { increment: 1 },
        },
      });
      if (count === 0) throw new ApiError('version_conflict');
      return toView(await tx.savedView.findUniqueOrThrow({ where: { id: current.id }, select }));
    });
  }
}

/**
 * Names are unique per user and page among live views. The check runs in the writing transaction;
 * two saves of one name by one user at the same instant are the only way past it.
 */
async function requireFreeName(
  tx: Pick<PrismaClient, 'savedView'>,
  userId: string,
  page: string,
  name: string,
): Promise<void> {
  const taken = await tx.savedView.count({ where: { userId, page, name, deletedAt: null } });
  if (taken > 0) throw new ApiError('already_exists', 'You already have a view with this name.');
}

const toView = (saved: {
  id: string;
  version: number;
  page: string;
  name: string;
  query: string;
}) => ({ ...saved, page: saved.page as Page }) satisfies View;
