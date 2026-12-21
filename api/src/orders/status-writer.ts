import type { EventOrigin, Prisma } from '@crm/db';
import type { CommissionStatus, ServiceStatus } from '@crm/domain';
import { ApiError } from '../common/api-error.js';

interface EventDetails {
  actorId: string;
  policyVersion: number;
  origin: EventOrigin;
  occurredAt: Date;
  reason?: string | null;
  forced?: boolean;
  idempotencyKey?: string | null;
}

export interface PayoutDetails extends EventDetails {
  amountCents?: number | null;
  payPeriod?: string | null;
  reference?: string | null;
}

interface Versioned {
  id: string;
  version: number;
}

/** Updates an order only if nobody changed it since it was read, and returns its new version. */
export async function updateOrder(
  tx: Prisma.TransactionClient,
  order: Versioned,
  data: Prisma.OrderUncheckedUpdateManyInput,
): Promise<number> {
  const { count } = await tx.order.updateMany({
    where: { id: order.id, version: order.version, deletedAt: null },
    data: { ...data, version: { increment: 1 } },
  });
  if (count === 0) throw new ApiError('version_conflict');
  return order.version + 1;
}

const common = (details: EventDetails) => ({
  createdById: details.actorId,
  policyVersion: details.policyVersion,
  origin: details.origin,
  occurredAt: details.occurredAt,
  reason: details.reason ?? null,
  forced: details.forced ?? false,
  idempotencyKey: details.idempotencyKey ?? null,
});

/**
 * The only way to change an order's status: history entry, status and stage move together. The
 * stage (`service_status`) stays the projection that commission and reconciliation read.
 */
export async function setService(
  tx: Prisma.TransactionClient,
  order: Versioned & { serviceStatus: ServiceStatus; statusId: string | null },
  to: { id: string; stage: ServiceStatus },
  details: EventDetails,
  data: Prisma.OrderUncheckedUpdateManyInput = {},
): Promise<number> {
  const version = await updateOrder(tx, order, {
    ...data,
    serviceStatus: to.stage,
    statusId: to.id,
  });
  await tx.serviceEvent.create({
    data: {
      ...common(details),
      orderId: order.id,
      fromStatus: order.serviceStatus,
      toStatus: to.stage,
      fromStatusId: order.statusId,
      toStatusId: to.id,
    },
  });
  return version;
}

/** The only way to change a commission status. */
export async function setCommission(
  tx: Prisma.TransactionClient,
  order: Versioned & { commissionStatus: CommissionStatus },
  to: CommissionStatus,
  details: PayoutDetails,
): Promise<number> {
  const version = await updateOrder(tx, order, { commissionStatus: to });
  await tx.payoutEvent.create({
    data: {
      ...common(details),
      orderId: order.id,
      fromStatus: order.commissionStatus,
      toStatus: to,
      amountCents: details.amountCents ?? null,
      payPeriod: details.payPeriod ?? null,
      reference: details.reference ?? null,
    },
  });
  return version;
}
