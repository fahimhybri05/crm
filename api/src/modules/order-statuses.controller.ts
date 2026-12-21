import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import { checkEdge } from '@crm/domain';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ApiError, invalid, isUniqueViolation } from '../common/api-error.js';
import { audit } from '../common/audit.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { PRISMA } from '../common/tokens.js';
import { loadStatusBook, type OrderStatusView, type StatusBook } from '../orders/status-book.js';

const { orderStatuses } = api;
type UpdateInput = RequestOf<typeof orderStatuses.update> & { version: number };
type Step = NonNullable<UpdateInput['body']['next']>[number];

@Controller()
export class OrderStatusesController {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  @Route(orderStatuses.list)
  async list(): Promise<ResponseOf<typeof orderStatuses.list>> {
    const book = await loadStatusBook(this.prisma);
    return { items: book.statuses.map((status) => book.view(status)) };
  }

  @Route(orderStatuses.create)
  create(
    @Input() { body }: RequestOf<typeof orderStatuses.create>,
    @CurrentActor() actor: Actor,
  ): Promise<OrderStatusView> {
    return this.prisma.$transaction(async (tx) => {
      const sortOrder =
        body.sortOrder ??
        ((await tx.orderStatus.aggregate({ _max: { sortOrder: true } }))._max.sortOrder ?? 0) + 10;
      const { id } = await tx.orderStatus.create({
        data: { ...body, sortOrder, createdById: actor.userId },
        select: { id: true },
      });
      await audit(tx, actor, 'order_status.created', 'order_status', id, {
        code: body.code,
        name: body.name,
        stage: body.stage,
      });
      return viewOf(await loadStatusBook(tx), id);
    });
  }

  @Route(orderStatuses.update)
  update(
    @Input() { params, body, version }: UpdateInput,
    @CurrentActor() actor: Actor,
  ): Promise<OrderStatusView> {
    return this.prisma
      .$transaction(async (tx) => {
        const before = await loadStatusBook(tx);
        const status = before.get(params.id);
        if (!status) throw new ApiError('not_found');
        if (status.version !== version) throw new ApiError('version_conflict');
        const staysDefault = status.defaultFor !== null;
        if (body.active === false && (staysDefault || body.isDefault)) {
          throw new ApiError('status_is_default');
        }
        if (body.isDefault && !status.active && body.active !== true) {
          throw new ApiError(
            'status_is_default',
            'Make the status active before it becomes the default.',
          );
        }
        const steps = body.next && checkSteps(before, status.id, body.next);

        if (body.isDefault && !staysDefault) {
          // One default per stage: the unique column needs the old one cleared first.
          await tx.orderStatus.updateMany({
            where: { defaultFor: status.stage },
            data: { defaultFor: null, version: { increment: 1 } },
          });
        }
        const { count } = await tx.orderStatus.updateMany({
          where: { id: status.id, version, deletedAt: null },
          data: {
            name: body.name,
            tone: body.tone,
            sortOrder: body.sortOrder,
            active: body.active,
            ...(body.isDefault && { defaultFor: status.stage }),
            version: { increment: 1 },
          },
        });
        if (count === 0) throw new ApiError('version_conflict');
        if (steps) await replaceSteps(tx, status.id, steps, actor);

        const { next, ...fields } = body;
        await audit(tx, actor, 'order_status.updated', 'order_status', status.id, {
          ...fields,
          ...(next && { next: describeSteps(before, next) }),
        });
        return viewOf(await loadStatusBook(tx), status.id);
      })
      .catch((error: unknown) => {
        // Another admin set a default for the same stage at the same moment.
        throw isUniqueViolation(error) ? new ApiError('version_conflict') : error;
      });
  }
}

function viewOf(book: StatusBook, id: string): OrderStatusView {
  const status = book.get(id);
  if (!status) throw new ApiError('not_found');
  return book.view(status);
}

/** Every step must reach a known status once, and leave the stage line only with override. */
function checkSteps(book: StatusBook, fromId: string, steps: readonly Step[]): Step[] {
  const from = book.get(fromId);
  if (!from) throw new ApiError('not_found');
  const seen = new Set<string>();
  return steps.map((step, index) => {
    const to = book.get(step.statusId);
    if (!to) throw invalid(`next.${index}.statusId`, 'The status does not exist');
    if (seen.has(to.id)) throw invalid(`next.${index}.statusId`, 'The status is listed twice');
    seen.add(to.id);
    const checked = checkEdge(from, to, step.needsOverride);
    if (!checked.ok && checked.error === 'same_status') {
      throw invalid(`next.${index}.statusId`, 'A status cannot lead to itself');
    }
    if (!checked.ok) {
      throw new ApiError(
        'step_needs_override',
        `${from.name} to ${to.name} goes against the stage line, so it needs an override.`,
      );
    }
    return step;
  });
}

/** Keeps every step row: removed steps get deleted_at, restored ones get it cleared. */
async function replaceSteps(
  tx: Prisma.TransactionClient,
  fromStatusId: string,
  steps: readonly Step[],
  actor: Actor,
): Promise<void> {
  const keep = steps.map((step) => step.statusId);
  await tx.orderStatusTransition.updateMany({
    where: { fromStatusId, deletedAt: null, toStatusId: { notIn: keep } },
    data: { deletedAt: new Date(), version: { increment: 1 } },
  });
  for (const [index, step] of steps.entries()) {
    const data = { needsOverride: step.needsOverride, sortOrder: index * 10, deletedAt: null };
    await tx.orderStatusTransition.upsert({
      where: { fromStatusId_toStatusId: { fromStatusId, toStatusId: step.statusId } },
      create: { fromStatusId, toStatusId: step.statusId, ...data, createdById: actor.userId },
      update: { ...data, version: { increment: 1 } },
    });
  }
}

const describeSteps = (book: StatusBook, steps: readonly Step[]) =>
  steps.map((step) => ({
    to: book.get(step.statusId)?.code ?? step.statusId,
    needsOverride: step.needsOverride,
  }));
