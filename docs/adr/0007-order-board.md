# ADR 0007: Order types, bulk changes and saved views

Status: accepted, 2026-12-21

## Context

The client specification of 2026-12 (`docs/NEW_PLAN.MD`, §5 and §6) adds an order type that sets the usual install date, a daily install board, changing many orders at once, and saved views of the orders list. Orders saved before have no type. Bulk changes must not weaken the per-order checks, the ownership scope (ADR 0005) or idempotency. Saved views are stored per user and must not keep customer names.

## Decision

- **Order type** (`orders.order_type`: residential, business, mobile, 5g) is a fact about the order, chosen by people. The days between sale and usual install per type are business answers and live in `BusinessPolicy.installOffsetDays`. The admin only suggests that date; the API never sets an install date on its own.
- **Guessing a type** (`inferOrderType`) is not a business rule: it is a starting value for orders created without a type and for orders saved before types existed, which people then correct. A business customer is business, an order of only 5G products is 5g, an order of only business products is business, anything else residential. No product marks a mobile order yet. Because nothing is computed from the guess other than the suggested date, it stays in code. If the business ever wants a type to drive commission or checks, the mapping moves into the policy first.
- **Bulk changes** (`POST /orders/bulk`) call the single-order paths, one transaction per order, so every check, scope rule and audit entry is the same as changing one order. The route needs `orders.view`; each kind of change needs its own permission (`orders.transition`, `orders.edit`, `orders.assign`). An order outside the user's scope is reported per row as `not_found`.
- **Idempotency without an event row.** Status changes already store their key on `service_events`. Date and assignee changes have no event row, so the whole bulk answer is stored in `idempotent_requests` (key, SHA-256 of the body, answer). The same key and body replay the stored answer; another body is refused; a second request while the first runs gets `request_in_progress`. A request that fails as a whole frees its key. A claim left without an answer for 5 minutes, after a crash, can be taken over. Rows are never deleted.
- **Saved views** store only the address keys a page allows, checked by zod in `packages/contracts` (`normalizeViewQuery`): filter ids, enums and dates for orders, and range, date and grouping for installs. Every value is from a fixed set or an id, so no free text, and no customer name, can be saved. A view belongs to one user; others get `not_found`.

## Consequences

- New order types need a migration, because the type is an enum.
- The install board lists at most 2,000 orders and 200 past-due orders and reports the full counts, so the page can say when it is cut short.
- `idempotent_requests` grows by one row per bulk request. It is small, but a later retention job may soft-delete rows older than the 24 hours the API promises.
