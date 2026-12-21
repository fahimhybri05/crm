import type { Prisma } from '@crm/db';
import { checkSameAccount, classifyAccountNumber, type BusinessPolicy } from '@crm/domain';
import { ApiError, invalid } from '../common/api-error.js';

interface AccountUse {
  number: string;
  /** The order being changed; absent for a new order. */
  orderId?: string;
  relatedOrderId?: string | null | undefined;
  actorId: string;
  policy: BusinessPolicy;
  /** Saves an unlinked second order anyway; the caller has checked orders.override. */
  overridden?: boolean;
}

/**
 * Finds or creates an account and applies rule R7. Updating the account row locks it until the
 * transaction ends, so two people cannot both pass the check at the same moment.
 */
export async function claimAccount(
  tx: Prisma.TransactionClient,
  use: AccountUse,
): Promise<{ id: string; warn: boolean; overridden: boolean }> {
  const identifier = classifyAccountNumber(use.number, use.policy);
  if (identifier.kind !== 'account') {
    throw invalid(
      'accountNumber',
      identifier.kind === 'order_number'
        ? 'This is an order number, not an account number'
        : 'The account number is not recognised',
    );
  }
  const key = { provider: 'rogers', number: identifier.number };
  const account = await tx.account.upsert({
    where: { provider_number: key },
    create: { ...key, type: identifier.type, createdById: use.actorId },
    update: { version: { increment: 1 } },
    select: { id: true },
  });
  const others = await tx.order.findMany({
    where: { accountId: account.id, deletedAt: null, id: { not: use.orderId } },
    select: { id: true },
  });
  const same = {
    existingOrders: others.length,
    linkedToExisting: others.some((order) => order.id === use.relatedOrderId),
  };
  const plain = checkSameAccount(same, use.policy);
  const decision = use.overridden
    ? checkSameAccount({ ...same, overridden: true }, use.policy)
    : plain;
  if (decision === 'block') throw new ApiError('duplicate_account');
  return { id: account.id, warn: decision === 'warn', overridden: plain === 'block' };
}
