import type { OrderType as DbOrderType, Prisma, PrismaClient } from '@crm/db';
import { inferOrderType, type OrderType } from '@crm/domain';

/** The database cannot name an enum value "5g", so it is stored as five_g. */
export const fromDbType = (type: DbOrderType | null): OrderType | null =>
  type === 'five_g' ? '5g' : type;

export const toDbType = (type: OrderType): DbOrderType => (type === '5g' ? 'five_g' : type);

/** The type of a new order without one, from its customer and products. */
export async function inferredType(
  tx: Prisma.TransactionClient,
  customerType: 'person' | 'business',
  productIds: readonly string[],
): Promise<DbOrderType> {
  const products = await tx.product.findMany({
    where: { id: { in: [...productIds] } },
    select: { category: true },
  });
  return toDbType(
    inferOrderType({ customerType, productCategories: products.map((p) => p.category) }),
  );
}

const BATCH = 500;

/**
 * Infers a type for orders saved before order types, a batch per call. Each order keeps its
 * updated_at, because a guessed type is not a change anyone made. Returns how many it set.
 */
export async function backfillOrderTypes(prisma: PrismaClient): Promise<number> {
  const orders = await prisma.order.findMany({
    where: { orderType: null },
    select: {
      id: true,
      updatedAt: true,
      customer: { select: { type: true } },
      lines: { where: { deletedAt: null }, select: { product: { select: { category: true } } } },
    },
    orderBy: { id: 'asc' },
    take: BATCH,
  });
  let changed = 0;
  for (const order of orders) {
    const type = inferOrderType({
      customerType: order.customer.type,
      productCategories: order.lines.map((line) => line.product.category),
    });
    const { count } = await prisma.order.updateMany({
      where: { id: order.id, orderType: null },
      data: { orderType: toDbType(type), updatedAt: order.updatedAt },
    });
    changed += count;
  }
  return changed;
}
