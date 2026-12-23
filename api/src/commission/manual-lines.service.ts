import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import { Controller, Inject, Injectable } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { scopedOrders } from '../common/scope.js';
import { PRISMA } from '../common/tokens.js';

const { commission } = api;
type ManualLine = ResponseOf<typeof commission.manualLines>['items'][number];

const manualLineSelect = {
  id: true,
  quantity: true,
  detail: true,
  agentAmountCents: true,
  dealerAmountCents: true,
  product: { select: { id: true, name: true } },
} satisfies Prisma.OrderLineSelect;

type ManualLineRow = Prisma.OrderLineGetPayload<{ select: typeof manualLineSelect }>;

const MANUAL_LINES = { deletedAt: null, product: { commissionMode: 'manual' } } as const;

const view = (line: ManualLineRow): ManualLine => ({
  lineId: line.id,
  product: line.product,
  quantity: line.quantity,
  detail: line.detail,
  agentAmountCents: line.agentAmountCents === null ? null : Number(line.agentAmountCents),
  dealerAmountCents: line.dealerAmountCents === null ? null : Number(line.dealerAmountCents),
});

/**
 * Commission amounts typed per order line, for products without a fixed value such as mobile
 * plans (spec §17 G10). Saving one moves the order's version, so the worker reprices its lines.
 */
@Injectable()
export class ManualLinesService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async list(orderId: string, actor: Actor): Promise<ResponseOf<typeof commission.manualLines>> {
    const order = await this.prisma.order.findFirst({
      where: { AND: [scopedOrders(actor), { id: orderId, deletedAt: null }] },
      select: {
        version: true,
        lines: { where: MANUAL_LINES, orderBy: { id: 'asc' }, select: manualLineSelect },
      },
    });
    if (!order) throw new ApiError('not_found');
    return { orderVersion: order.version, items: order.lines.map(view) };
  }

  async set(
    { params, body }: RequestOf<typeof commission.setManualLine>,
    version: number,
    actor: Actor,
  ): Promise<ResponseOf<typeof commission.setManualLine>> {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { AND: [scopedOrders(actor), { id: params.id, deletedAt: null }] },
        select: { id: true },
      });
      if (!order) throw new ApiError('not_found');
      const line = await tx.orderLine.findFirst({
        where: { id: params.lineId, orderId: params.id, deletedAt: null },
        select: {
          agentAmountCents: true,
          dealerAmountCents: true,
          product: { select: { commissionMode: true } },
        },
      });
      if (!line) throw new ApiError('not_found');
      if (line.product.commissionMode !== 'manual') throw new ApiError('not_manual_line');
      // The order's version guards the amounts and makes the worker reprice its commission.
      const { count } = await tx.order.updateMany({
        where: { id: params.id, version, deletedAt: null },
        data: { version: { increment: 1 } },
      });
      if (count === 0) throw new ApiError('version_conflict');
      const agentAmountCents =
        body.agentAmountCents === null ? null : BigInt(body.agentAmountCents);
      const dealerAmountCents =
        body.dealerAmountCents === null ? null : BigInt(body.dealerAmountCents);
      const saved = await tx.orderLine.update({
        where: { id: params.lineId },
        data: { agentAmountCents, dealerAmountCents, version: { increment: 1 } },
        select: manualLineSelect,
      });
      await audit(tx, actor, 'order_line.amounts_set', 'order_line', params.lineId, {
        orderId: params.id,
        agentAmountCents: { from: toNumber(line.agentAmountCents), to: body.agentAmountCents },
        dealerAmountCents: { from: toNumber(line.dealerAmountCents), to: body.dealerAmountCents },
      });
      return { orderVersion: version + 1, item: view(saved) };
    });
  }
}

const toNumber = (value: bigint | null): number | null => (value === null ? null : Number(value));

@Controller()
export class ManualLinesController {
  constructor(@Inject(ManualLinesService) private readonly service: ManualLinesService) {}

  @Route(commission.manualLines)
  list(
    @Input() { params }: RequestOf<typeof commission.manualLines>,
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof commission.manualLines>> {
    return this.service.list(params.id, actor);
  }

  @Route(commission.setManualLine)
  set(
    @Input() input: RequestOf<typeof commission.setManualLine> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<ResponseOf<typeof commission.setManualLine>> {
    return this.service.set(input, input.version, actor);
  }
}
