import type { Prisma } from '@crm/db';
import { NO_ACCESS_SETTINGS, resolveAccess, type ResolvedAccess } from '@crm/domain';

/** What a user row must include to work out the user's access. */
export const accessInclude = {
  roles: { include: { role: { include: { permissions: true } } } },
  access: { where: { deletedAt: null } },
} satisfies Prisma.UserInclude;
type UserWithAccess = Prisma.UserGetPayload<{ include: typeof accessInclude }>;

export function accessOf(user: UserWithAccess): ResolvedAccess {
  const roles = user.roles.map(({ role }) => role).filter((role) => !role.deletedAt);
  return resolveAccess({
    userId: user.id,
    agentId: user.agentId,
    roles: roles.map((role) => ({
      orderScope: role.orderScope,
      showsCommission: role.showsCommission,
      permissions: role.permissions.map((entry) => entry.permission),
    })),
    settings: user.access ?? NO_ACCESS_SETTINGS,
  });
}

/** Whether orders can be assigned to the user: they must be able to see them. */
export const takesOrders = (access: ResolvedAccess): boolean =>
  access.permissions.includes('orders.view') && access.scope.kind !== 'own';

/** Whether the user can see an order, or a record without an order when orderless. */
export function seesOrder(
  access: ResolvedAccess,
  order: { agentId: string; assignedEmployeeId: string | null } | null,
): boolean {
  const { scope } = access;
  if (scope.kind === 'all') return true;
  if (!order) return false;
  return scope.kind === 'assigned'
    ? order.assignedEmployeeId === scope.userId
    : scope.agentId !== null && order.agentId === scope.agentId;
}
