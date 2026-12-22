import type { Prisma } from '@crm/db';
import type { Actor } from './actor.js';

/**
 * The orders an actor may see. Every read of orders, and of records reached through them, ANDs
 * this in, so a record outside the scope answers 404 as if it did not exist.
 *
 * Combine these conditions with AND: [scope, { ... }], never by spreading them, because a later
 * key such as "id" would replace the scope's own condition. They are wrapped in AND as well, so a
 * stray spread cannot widen the scope.
 */
export function scopedOrders(actor: Pick<Actor, 'scope'>): Prisma.OrderWhereInput {
  const { scope } = actor;
  switch (scope.kind) {
    case 'all':
      return {};
    case 'assigned':
      return { AND: [{ assignedEmployeeId: scope.userId }] };
    case 'own':
      return { AND: [scope.agentId ? { agentId: scope.agentId } : { id: { in: [] } }] };
  }
}

/** Customers with at least one order in the actor's scope. */
export const scopedCustomers = (actor: Actor): Prisma.CustomerWhereInput =>
  actor.scope.kind === 'all'
    ? {}
    : { orders: { some: { AND: [scopedOrders(actor), { deletedAt: null }] } } };

/** Exceptions on orders in the actor's scope. Exceptions without an order need every order. */
export const scopedExceptions = (actor: Actor): Prisma.OrderExceptionWhereInput =>
  actor.scope.kind === 'all' ? {} : { order: { is: scopedOrders(actor) } };

/**
 * Agents whose pay statement an actor may read: every agent with every order in scope, otherwise
 * only the agent linked to the login.
 */
export function payAgents(actor: Actor): Prisma.AgentWhereInput {
  if (actor.scope.kind === 'all') return {};
  return { AND: [actor.agentId ? { id: actor.agentId } : { id: { in: [] } }] };
}

/** Agents an actor may name: an agent login sees only its own agent. */
export function scopedAgents(actor: Actor): Prisma.AgentWhereInput {
  const { scope } = actor;
  if (scope.kind !== 'own') return {};
  return { AND: [scope.agentId ? { id: scope.agentId } : { id: { in: [] } }] };
}
