import { shiftDate, type IsoDate } from './dates.js';
import type { BusinessPolicy } from './policy.js';

/** What was sold, which decides the default install date (spec §5.5). */
export const ORDER_TYPES = ['residential', 'business', 'mobile', '5g'] as const;
export type OrderType = (typeof ORDER_TYPES)[number];

/** The install date a new order starts with: the sale date plus the policy's offset for its type. */
export const defaultInstallDate = (
  saleDate: IsoDate,
  type: OrderType,
  policy: Pick<BusinessPolicy, 'installOffsetDays'>,
): IsoDate => shiftDate(saleDate, policy.installOffsetDays[type]);

/**
 * A best guess for an order that has no type: a business customer is `business`, an order whose
 * products are all 5G is `5g`, all mobile `mobile`, anything else `residential`. Used for new orders without a type and for orders saved before types
 * existed; people correct it on the order.
 */
export function inferOrderType(order: {
  customerType: 'person' | 'business';
  productCategories: readonly string[];
}): OrderType {
  if (order.customerType === 'business') return 'business';
  const { productCategories: categories } = order;
  if (categories.length > 0 && categories.every((category) => category === '5g')) return '5g';
  if (categories.length > 0 && categories.every((category) => category === 'mobile')) {
    return 'mobile';
  }
  if (categories.length > 0 && categories.every((category) => category === 'business')) {
    return 'business';
  }
  return 'residential';
}
