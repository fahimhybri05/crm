import type { api, ResponseOf } from '@crm/contracts';
import type { Prisma, PrismaClient, ServiceStatus, StatusTone } from '@crm/db';
import { nextStatuses, SERVICE_STATUSES, statusFlags, type StatusEdge } from '@crm/domain';
import { ApiError } from '../common/api-error.js';

export type OrderStatusView = ResponseOf<typeof api.orderStatuses.list>['items'][number];
type StatusRef = ResponseOf<typeof api.orders.get>['status'];
type AllowedStatus = ResponseOf<typeof api.orders.get>['allowedStatuses'][number];

export interface StatusRow {
  id: string;
  code: string;
  name: string;
  stage: ServiceStatus;
  defaultFor: ServiceStatus | null;
  tone: StatusTone;
  sortOrder: number;
  active: boolean;
  version: number;
}

const STATUS_SELECT = {
  id: true,
  code: true,
  name: true,
  stage: true,
  defaultFor: true,
  tone: true,
  sortOrder: true,
  active: true,
  version: true,
} as const satisfies Prisma.OrderStatusSelect;

/** Statuses and steps as configured now. The table is small, so it is read whole when needed. */
export class StatusBook {
  private readonly byId: ReadonlyMap<string, StatusRow>;

  constructor(
    readonly statuses: readonly StatusRow[],
    readonly edges: readonly StatusEdge[],
  ) {
    this.byId = new Map(statuses.map((status) => [status.id, status]));
  }

  get(id: string): StatusRow | undefined {
    return this.byId.get(id);
  }

  /** The status the system uses for a stage, for imports, rollbacks and stage-only requests. */
  defaultFor(stage: ServiceStatus): StatusRow {
    const status = this.statuses.find((s) => s.defaultFor === stage);
    // The migration and seed create one per stage, and the API never removes it.
    if (!status) throw new Error(`No default order status for stage ${stage}`);
    return status;
  }

  /**
   * An order's current status. The stage (`service_status`) is the truth: a status on another
   * stage (an order moved by an older release, or not reached by the backfill) gives way to the
   * stage default.
   */
  current(order: { statusId: string | null; serviceStatus: ServiceStatus }): StatusRow {
    const status = order.statusId ? this.get(order.statusId) : undefined;
    return status?.stage === order.serviceStatus ? status : this.defaultFor(order.serviceStatus);
  }

  /** The status an order shows, in the form of order lists and details. */
  ref(order: { statusId: string | null; serviceStatus: ServiceStatus }): StatusRef {
    const { id, code, name, tone } = this.current(order);
    return { id, code, name, tone };
  }

  allowedFrom(order: { statusId: string | null; serviceStatus: ServiceStatus }): AllowedStatus[] {
    return nextStatuses(this.current(order), this.edges, this.statuses).map(
      ({ status, needsOverride }) => ({
        id: status.id,
        code: status.code,
        name: status.name,
        tone: status.tone,
        stage: status.stage,
        needsOverride,
      }),
    );
  }

  view(status: StatusRow): OrderStatusView {
    return {
      id: status.id,
      version: status.version,
      code: status.code,
      name: status.name,
      stage: status.stage,
      tone: status.tone,
      sortOrder: status.sortOrder,
      active: status.active,
      isDefault: status.defaultFor !== null,
      ...statusFlags(status.stage),
      next: this.edges
        .filter((edge) => edge.fromId === status.id)
        .map((edge) => ({ statusId: edge.toId, needsOverride: edge.needsOverride })),
    };
  }
}

export async function loadStatusBook(
  db: Prisma.TransactionClient | PrismaClient,
): Promise<StatusBook> {
  const [statuses, edges] = await Promise.all([
    db.orderStatus.findMany({
      where: { deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: STATUS_SELECT,
    }),
    db.orderStatusTransition.findMany({
      where: { deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      select: { fromStatusId: true, toStatusId: true, needsOverride: true },
    }),
  ]);
  return new StatusBook(
    statuses,
    edges.map((edge) => ({
      fromId: edge.fromStatusId,
      toId: edge.toStatusId,
      needsOverride: edge.needsOverride,
    })),
  );
}

/**
 * Resolves the status a transition asks for. By id, it is that status. By stage (older clients and
 * imports), it is a configured step from the current status into that stage, preferring the stage
 * default; with no such step it is the stage default, which then needs an override.
 */
export function targetStatus(
  book: StatusBook,
  from: StatusRow,
  input: { to?: ServiceStatus | undefined; toStatusId?: string | undefined },
): StatusRow {
  if (input.toStatusId) {
    const status = book.get(input.toStatusId);
    if (!status) throw new ApiError('invalid_reference', 'The status does not exist.');
    return status;
  }
  const stage = input.to;
  if (!stage) throw new ApiError('validation_failed', 'Send either "to" or "toStatusId".');
  const steps = nextStatuses(from, book.edges, book.statuses).filter(
    ({ status }) => status.stage === stage,
  );
  const pick =
    steps.find(({ status, needsOverride }) => status.defaultFor !== null && !needsOverride) ??
    steps.find(({ needsOverride }) => !needsOverride);
  return pick?.status ?? book.defaultFor(stage);
}

const BACKFILL_BATCH = 500;
/** Batches per worker pass, so a large backlog never holds up imports and agent pay. */
const BACKFILL_BATCHES_PER_PASS = 20;

/**
 * Gives each order the default status of its stage when it has no status, or when its status sits
 * on another stage (an order moved by a release older than configurable statuses). Safe to rerun,
 * and resumes where it stopped. Returns how many orders it changed in this pass.
 */
export async function backfillOrderStatuses(prisma: PrismaClient): Promise<number> {
  const book = await loadStatusBook(prisma);
  let changed = 0;
  for (let pass = 0; pass < BACKFILL_BATCHES_PER_PASS; pass += 1) {
    let round = 0;
    for (const stage of SERVICE_STATUSES) {
      const where = {
        serviceStatus: stage,
        OR: [{ statusId: null }, { status: { stage: { not: stage } } }],
      } satisfies Prisma.OrderWhereInput;
      const batch = await prisma.order.findMany({
        where,
        select: { id: true },
        orderBy: { id: 'asc' },
        take: BACKFILL_BATCH,
      });
      if (batch.length === 0) continue;
      // The condition is repeated: an order that moved meanwhile already has a matching status.
      const { count } = await prisma.order.updateMany({
        where: { AND: [where, { id: { in: batch.map((order) => order.id) } }] },
        data: { statusId: book.defaultFor(stage).id },
      });
      round += count;
    }
    changed += round;
    if (round === 0) return changed;
  }
  return changed;
}
