import type { api, ResponseOf } from '@crm/contracts';
import type { PrismaClient } from '@crm/db';
import { Inject, Injectable } from '@nestjs/common';
import { can, type Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { customerName, toIsoDate } from '../common/format.js';
import { decodeCursor, encodeCursor } from '../common/paging.js';
import { PolicyService } from '../common/policy.service.js';
import { scopedOrders } from '../common/scope.js';
import { LeadsService } from '../leads/leads.service.js';
import { PRISMA } from '../common/tokens.js';
import { claimAccount } from './accounts.js';
import { OrderReader } from './order-reader.js';
import type { OrderDetail } from './order-view.js';
import { Reconciler } from './reconciler.js';

type DeletedPage = ResponseOf<typeof api.orders.deleted>;

/**
 * Soft delete and restore. Only orders that owe no money can go, so deleting never moves a
 * commission line: a live order must be cancelled first, which runs the usual void or clawback.
 */
@Injectable()
export class OrderDeletion {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PolicyService) private readonly policies: PolicyService,
    @Inject(OrderReader) private readonly reader: OrderReader,
    @Inject(Reconciler) private readonly reconciler: Reconciler,
    @Inject(LeadsService) private readonly leads: LeadsService,
  ) {}

  async remove(id: string, reason: string, version: number, actor: Actor): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { AND: [scopedOrders(actor), { id, deletedAt: null }] },
        select: { version: true, serviceStatus: true, commissionStatus: true },
      });
      if (!order) throw new ApiError('not_found');
      if (order.version !== version) throw new ApiError('version_conflict');
      const settled =
        ['draft', 'cancelled'].includes(order.serviceStatus) &&
        ['not_due', 'void'].includes(order.commissionStatus);
      if (!settled) throw new ApiError('order_not_deletable');
      const { count } = await tx.order.updateMany({
        where: { id, version },
        data: { deletedAt: new Date(), version: { increment: 1 } },
      });
      if (count === 0) throw new ApiError('version_conflict');
      await tx.orderException.updateMany({
        where: { orderId: id, status: { in: ['open', 'in_progress'] }, deletedAt: null },
        data: {
          status: 'resolved',
          resolution: 'The order was deleted.',
          version: { increment: 1 },
        },
      });
      await this.leads.reopenForDeletedOrder(tx, id, actor);
      await audit(tx, actor, 'order.deleted', 'order', id, { reason });
    });
  }

  async restore(
    id: string,
    { reason, duplicateReason }: { reason: string; duplicateReason?: string | undefined },
    actor: Actor,
  ): Promise<OrderDetail> {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { AND: [scopedOrders(actor), { id, deletedAt: { not: null } }] },
        select: { relatedOrderId: true, account: { select: { number: true } } },
      });
      if (!order) throw new ApiError('not_found');
      const { policy, today } = await this.policies.current(tx);
      // Another order may have taken the account while this one was deleted: R7 applies as on a save.
      const overridden = Boolean(duplicateReason) && can(actor, 'orders.override');
      if (order.account) {
        await claimAccount(tx, {
          number: order.account.number,
          orderId: id,
          relatedOrderId: order.relatedOrderId,
          actorId: actor.userId,
          policy: policy.config,
          overridden,
        });
      }
      // Two people restoring at once: only one of them does.
      const { count } = await tx.order.updateMany({
        where: { id, deletedAt: { not: null } },
        data: { deletedAt: null, version: { increment: 1 } },
      });
      if (count === 0) throw new ApiError('not_found');
      await this.reconciler.checkOrder(tx, id, policy, today);
      await audit(tx, actor, 'order.restored', 'order', id, {
        reason,
        ...(overridden && { duplicateReason }),
      });
      return this.reader.get(id, {}, tx);
    });
  }

  async deleted(
    query: { cursor?: string | undefined; limit: number },
    actor: Actor,
  ): Promise<DeletedPage> {
    const after = query.cursor ? decodeCursor(query.cursor) : null;
    const rows = await this.prisma.order.findMany({
      where: {
        AND: [
          scopedOrders(actor),
          { deletedAt: { not: null } },
          ...(after
            ? [
                {
                  OR: [
                    { deletedAt: { lt: new Date(after[0]) } },
                    { deletedAt: new Date(after[0]), id: { lt: after[1] } },
                  ],
                },
              ]
            : []),
        ],
      },
      orderBy: [{ deletedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      select: {
        id: true,
        orderNumber: true,
        saleDate: true,
        deletedAt: true,
        account: { select: { number: true } },
        customer: { select: { firstName: true, lastName: true, legalName: true } },
      },
    });
    const page = rows.slice(0, query.limit);
    const entries = await this.prisma.auditLog.findMany({
      where: {
        action: 'order.deleted',
        entity: 'order',
        entityId: { in: page.map((row) => row.id) },
      },
      orderBy: { at: 'desc' },
      select: { entityId: true, actorId: true, diff: true },
    });
    const latest = new Map<string, (typeof entries)[number]>();
    for (const entry of entries) if (!latest.has(entry.entityId)) latest.set(entry.entityId, entry);
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(entries.map((entry) => entry.actorId))] } },
      select: { id: true, displayName: true },
    });
    const names = new Map(users.map((user) => [user.id, user.displayName]));
    const last = page.at(-1);
    return {
      items: page.map((row) => {
        const entry = latest.get(row.id);
        const diff = entry?.diff as { reason?: unknown } | undefined;
        return {
          id: row.id,
          customerName: customerName(row.customer),
          accountNumber: row.account?.number ?? null,
          orderNumber: row.orderNumber,
          saleDate: toIsoDate(row.saleDate),
          deletedAt: (row.deletedAt ?? new Date(0)).toISOString(),
          deletedBy: entry
            ? { id: entry.actorId, name: names.get(entry.actorId) ?? 'Unknown user' }
            : null,
          reason: typeof diff?.reason === 'string' ? diff.reason : null,
        };
      }),
      nextCursor:
        rows.length > query.limit && last?.deletedAt
          ? encodeCursor(last.deletedAt.toISOString(), last.id)
          : null,
    };
  }
}
