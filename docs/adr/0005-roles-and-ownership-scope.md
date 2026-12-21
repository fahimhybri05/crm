# ADR 0005: Roles carry an order scope, and every order read is scoped

Status: accepted, 2026-12-21

## Context

The client specification of 2026-12 (`docs/NEW_PLAN.MD`, §3) adds Agent and Employee logins. An agent may see only their own orders, customers and earnings, and no total may reveal another agent's. An employee sees every order or only the orders assigned to them, and sees commission amounts only when allowed. A record outside a user's reach must answer 404, so its existence does not leak. Agents must never see the dealer's commission.

CLAUDE.md forbids checking role names in code, so the scope cannot depend on a role being called "agent".

## Decision

- `roles.order_scope` (`all`, `assigned` or `own`) and `roles.shows_commission` are data. A user gets the broadest scope among their roles.
- `user_access` holds a user's own settings: `order_scope`, `can_view_commission`, `can_change_status` and `can_export`. Each is nullable; null keeps what the roles give. A setting can only take permissions away, never add one. `resolveAccess` in `packages/domain/src/access.ts` computes the result, and the session check applies it on every request.
- `users.agent_id` links one login to one agent (unique). An `own` scope without a linked agent matches no order.
- `orders.assigned_employee_id` drives the `assigned` scope. Assigning needs `orders.assign`, and a user with the `assigned` scope who creates an order is assigned to it.
- `api/src/common/scope.ts` turns the scope into Prisma conditions. Every read of orders, customers, exceptions, notes, reports, exports and agent statements ANDs them in, so an out-of-scope id answers 404 and aggregates count only what the user may see. The conditions are combined with `AND: [scope, {...}]`, never by spreading: a later `id` key would replace the scope's own condition.
- A narrower scope also removes permissions that act on every order or agent at once: `imports.*`, `audit.view`, `users.manage`, `policies.manage`, `payouts.view`, `payouts.record`, `commission.rates` and `commission.pay`.
- Assigning an order or an exception checks that the assignee can see it: an `own`-scope login cannot take orders, and an exception goes only to someone who sees its order.
- New permissions: `orders.assign`, `orders.reassign_agent`, `commission.view_own` (an agent's own statement) and `commission.view_dealer` (provider payment amounts, which are the dealer's commission). Existing roles keep what they could do.
- An agent's login creates orders only for its own agent, cannot change status (no `orders.transition`), and cannot reassign an order or settle an agent-credit question (`confirmAgent`), which need `orders.reassign_agent`.
- An agent's own statement needs `commission.view_own`. Outside the `all` scope it shows only the agent linked to the login.

## Consequences

- Access changes take effect when a session is checked. Changing a user's roles, agent or settings also ends their sessions.
- Agent-pay summaries, rates, waiting orders and the CSV cover every agent. They need `payouts.view` (the CSV also `reports.export`), which agents do not have; an employee gets it only when allowed to see commission and seeing every order.
- Agents get `customers.unmask` and `customers.edit` for their own customers, which departs from CLAUDE.md's masking of personal data for agents. Unmasking stays audited. Confirm with the business.
- New modules must use the scope helpers for any read that reaches orders. The IDOR tests in `api/test/api.test.ts` cover each current endpoint.
