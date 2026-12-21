# ADR 0006: Configurable order statuses sit on fixed service stages

Status: accepted, 2026-12-21

## Context

The client specification of 2026-12 (`docs/NEW_PLAN.MD`, §5.3) makes order statuses a configurable list: the dealer names them, colours them and decides the steps between them. It also requires that commission must not depend on status names, and gives each status semantic flags (`is_installed`, `is_cancelled`, `is_open`).

The CRM already has a fixed service line (`draft → booked → scheduled → installed → disconnected`, with `cancelled`), stored in `orders.service_status`. Commission (`commissionAfterService`), reconciliation rules R1–R8, agent pay, imports and reports all read it. Free flags on each status could contradict each other (a status both installed and cancelled) and would force every one of those readers to change at once.

## Decision

- Each configurable status (`order_statuses`) has a **stage**: one of the six service stages, fixed when the status is added. The stage is the semantic flag: `installed` earns commission, `cancelled` and `disconnected` are cancelled, `booked` and `scheduled` are open (`statusFlags` in `packages/domain/src/order-statuses.ts`). A stage can hold several statuses, for example "Scheduled" and "Tech rescheduled".
- `orders.service_status` stays, as the projection of the current status's stage. Commission, R1–R8, agent pay, imports and reports keep reading it unchanged. `orders.status_id` holds the configured status. `setService` writes both, and `service_events` records both stage and status ids.
- Steps live in `order_status_transitions` (from, to, `needs_override`). A step that goes against the stage line (for example installed back to scheduled) must be marked `needs_override`, so it still needs `orders.override` and a reason. A step between two statuses of one stage changes only the label: commission does not move.
- One status per stage is its default (`default_for`, unique). The system uses it when it knows only a stage: new orders, imports and import rollbacks. A request that names only a stage (`to`, kept for older clients) takes a configured step into that stage, preferring the default.
- A status's stage never changes, and the default of a stage cannot be hidden. Statuses and steps are never deleted; a removed step keeps its row with `deleted_at`.
- Orders saved before this change get the default status of their stage from a batched, re-runnable worker step. Until then they show that default with `id: null`.
- Managing statuses needs `reference.manage`, like products and lead sources.

## Consequences

- The dealer can rename, colour, reorder, add and hide statuses and change the steps without a code change or a migration.
- The stage line itself (which stages exist and which stage steps are normal) stays fixed in code. Changing it is a state machine change and needs the business's approval, as before.
- `orders.service_status` is not dropped: it remains the stage. The spec's `pay_status` is still the separate commission status.
- The daily install board, bulk status changes and saved views (M3) filter by status or by stage flags, never by status name.
