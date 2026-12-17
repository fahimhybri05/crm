import { api, type RequestOf, type ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient } from '@crm/db';
import { Controller, Inject } from '@nestjs/common';
import type { Actor } from '../common/actor.js';
import { ApiError } from '../common/api-error.js';
import { audit, changes } from '../common/audit.js';
import { customerName } from '../common/format.js';
import { afterId, toPage } from '../common/paging.js';
import { CurrentActor, Input, Route } from '../common/route.js';
import { PRISMA } from '../common/tokens.js';
import { exceptionMessage } from '../orders/exception-messages.js';
import { OPEN_EXCEPTION } from '../orders/order-view.js';

const { exceptions } = api;
type ExceptionView = ResponseOf<typeof exceptions.update>;

const include = {
  order: { select: { customer: true } },
  assignee: { select: { id: true, displayName: true } },
} satisfies Prisma.OrderExceptionInclude;

const importId = (details: unknown): string | null =>
  typeof details === 'object' && details && 'importId' in details ? String(details.importId) : null;

const view = (
  row: Prisma.OrderExceptionGetPayload<{ include: typeof include }>,
): ExceptionView => ({
  id: row.id,
  version: row.version,
  ruleCode: row.ruleCode,
  severity: row.severity,
  status: row.status,
  message: exceptionMessage(row.ruleCode, row.details),
  orderId: row.orderId,
  customerName: row.order && customerName(row.order.customer),
  importId: importId(row.details),
  assignee: row.assignee && { id: row.assignee.id, name: row.assignee.displayName },
  resolution: row.resolution,
  createdAt: row.createdAt.toISOString(),
});

@Controller()
export class ExceptionsController {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  @Route(exceptions.list)
  async list(
    @Input() { query }: RequestOf<typeof exceptions.list>,
  ): Promise<ResponseOf<typeof exceptions.list>> {
    const { cursor, limit, status, ...filters } = query;
    const rows = await this.prisma.orderException.findMany({
      where: {
        ...OPEN_EXCEPTION,
        ...(status && { status }),
        ...filters,
        ...afterId(cursor),
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
      include,
    });
    return toPage(rows, limit, view);
  }

  @Route(exceptions.summary)
  async summary(): Promise<ResponseOf<typeof exceptions.summary>> {
    const groups = await this.prisma.orderException.groupBy({
      by: ['ruleCode'],
      where: OPEN_EXCEPTION,
      _count: { _all: true },
    });
    const samples = await this.prisma.orderException.findMany({
      where: OPEN_EXCEPTION,
      distinct: ['ruleCode'],
      select: { ruleCode: true, details: true },
    });
    const details = new Map(samples.map((sample) => [sample.ruleCode, sample.details]));
    return {
      items: groups
        .map(({ ruleCode, _count }) => ({
          ruleCode,
          message: exceptionMessage(ruleCode, details.get(ruleCode)),
          count: _count._all,
        }))
        .sort((a, b) => b.count - a.count || a.ruleCode.localeCompare(b.ruleCode)),
    };
  }

  @Route(exceptions.update)
  update(
    @Input() { params, body, version }: RequestOf<typeof exceptions.update> & { version: number },
    @CurrentActor() actor: Actor,
  ): Promise<ExceptionView> {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.orderException.findFirst({
        where: { id: params.id, deletedAt: null },
      });
      if (!before) throw new ApiError('not_found');
      if (body.assigneeId) {
        const assignee = await tx.user.findFirst({
          where: { id: body.assigneeId, active: true, deletedAt: null },
        });
        if (!assignee) throw new ApiError('invalid_reference', 'The user does not exist.');
      }
      const { count } = await tx.orderException.updateMany({
        where: { id: params.id, version },
        data: { ...body, version: { increment: 1 } },
      });
      if (count === 0) throw new ApiError('version_conflict');
      await audit(tx, actor, 'exception.updated', 'exception', params.id, changes(before, body));
      return view(await tx.orderException.findUniqueOrThrow({ where: { id: params.id }, include }));
    });
  }
}
