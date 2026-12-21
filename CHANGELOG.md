# Changelog

This project follows [Semantic Versioning](https://semver.org).

## [0.12.0] - 2026-12-21

### Added

- Order type: residential, business, mobile or 5G (spec `docs/NEW_PLAN.MD` §5). A new order without one gets a best guess: a business customer is business, an order of 5G products only is 5G, anything else residential. The type shows on orders, filters the list and can be changed on the order.
- Install date suggestion: the sale date plus the days set per order type in the business rules (`installOffsetDays`, default residential 3, business 7, mobile 0, 5G 0). New orders offer it; people pick the date.
- Duplicate account override: with `orders.override`, a second order on an account can be saved as a separate order with a reason (`duplicateReason`). The reason goes to the audit log and to the R7 exception, which stays open for a second look. When the business rules already allow second orders, the reason is still kept; when they block them, the order is refused with or without a reason. Linking as a renewal or add-on still works as before.
- Installs page: open orders to install today, tomorrow, in the next 7 days or on a day, grouped by product or agent, with the orders past due. It prints as a run sheet, and says when the list is cut short. `api`: `GET /orders/install-board`, with `total` and `pastDueTotal`.
- Counts above the orders list (total, open, installed, cancelled) for the current filters. `api`: `GET /orders/counts`.
- Changing many orders at once: status, install date or the assigned person, from a selection on the orders list (ADR 0007). Each order is changed in its own transaction with the usual checks and audit entry, and the result lists the orders that could not be changed; Retry sends only those. Each kind of change needs its own permission. `api`: `POST /orders/bulk` (with `Idempotency-Key`, at most 200 orders). Its answer is stored in the new table `idempotent_requests`, so a repeated request changes nothing, the same key with another body is refused, and a repeat while the first still runs gets the new error `request_in_progress`.
- Saved views: each user can save the filters and sort of the orders list or the installs page under a name. Only the page's own filter, sort and layout keys with valid values can be saved, so no search text or other free text is stored. `api`: `GET`, `POST /saved-views` and `PATCH /saved-views/:id`.
- Choosing the columns of the orders CSV. `api`: `columns` on `GET /reports/orders.csv`, and an "Order type" column.
- Worker: gives orders saved before this release a best-guess type, 500 at a time. It keeps their "Last changed" time. An index on `orders.order_type` keeps this check cheap once every order has a type.

### Changed

- The orders list subtitle shows the counts instead of a description.
- Printing a page hides the sidebar.
- `admin`: a selection box in a table is named after its row (the customer, on orders), and a click just beside it ticks it instead of opening the row.

### Upgrade

- Run `pnpm db:deploy` for migrations `20261221100000_order_types_and_views` and `20261221110000_bulk_idempotency`. They add the nullable column `orders.order_type` with an index, and the tables `saved_views` and `idempotent_requests`. Then restart `./run.sh`: the worker fills the order types within a few minutes. Check the guessed types of business and mobile orders afterwards.

## [0.11.0] - 2026-12-21

### Added

- Configurable order statuses (spec `docs/NEW_PLAN.MD` §5.3, ADR 0006). Each status has a name, a colour, a position and a stage: one of draft, booked, scheduled, installed, cancelled or disconnected. The stage decides what the status means for commission, checks and agent pay, so names can change freely. A stage can hold several statuses, for example "Scheduled" and "Tech rescheduled".
- Configurable steps between statuses. A step against the stage line, such as re-opening an install, needs `orders.override` and a reason. The defaults match the old line, plus re-opening an install with override.
- `api`: `GET`, `POST /order-statuses` and `PATCH /order-statuses/:id` (with `If-Match`). Orders show `status` and `allowedStatuses`, `/orders` filters by `statusId`, and `POST /orders/:id/transitions` takes `toStatusId`. History entries carry the status names of the time, and the orders CSV has a Status column.
- `admin`: an Order statuses page under Administration to add statuses, edit names, colours, positions and defaults, and set the steps. Orders show the status name, the "Change status" button (formerly "Update service") lists the configured steps, and the orders list filters by status.
- Worker: gives orders saved before this release the default status of their stage, in batches of 500 and at most 10,000 orders a pass. It also repairs an order whose status sits on another stage, as an older release still running during a deploy could leave it. A failure is logged and retried on the next pass, without holding up imports or agent pay.
- Database: a default status must sit on its own stage and stay active (CHECK `order_statuses_default_check`).

### Changed

- A step between two statuses of one stage changes only the status: the service stage and commission stay as they were.
- `POST /orders/:id/transitions` with `to` (a stage) still works, for older clients. It takes a configured step into that stage, preferring the stage default.
- Imports and new orders use the default status of the stage they set. Undoing an import restores the exact status the order had.
- The stage is the truth: an order whose status sits on another stage shows, and moves from, its stage's default status. A step stored outside the stage line still needs an override.
- Two admins making different statuses the default of one stage at the same moment get `version_conflict` instead of `already_exists`.

### Upgrade

- Run `pnpm db:deploy` for migrations `20261221062350_configurable_statuses` and `20261221090000_order_status_checks`. It adds tables and nullable columns, and the six default statuses with their steps. Then restart the worker: it fills `orders.status_id` within a few seconds. Until then, orders show their stage's default status.

## [0.10.0] - 2026-12-21

### Added

- Agent and Employee roles (spec `docs/NEW_PLAN.MD` §3, ADR 0005). Each role has an order scope: every order, orders assigned to the user, or the orders of the agent linked to the login. Agents create orders only for themselves, cannot change status or reassign an order, see their own pay statement, and never see the dealer's commission. Employees see commission amounts only when their setting allows it.
- Per-user access settings (`user_access`): order scope, see commission amounts, change service status, export reports. Each one can only take away what the roles give.
- One login per agent (`users.agent_id`) and an assigned employee per order (`orders.assigned_employee_id`).
- Permissions `orders.assign`, `orders.reassign_agent`, `commission.view_own` and `commission.view_dealer`. Existing roles keep what they could do.
- `api`: `GET /users/assignable`. `/auth/session` returns `agentId` and `orderScope`. Users take `agentId` and `access`, roles show their scope, orders take and show `assignedEmployeeId`, and `/orders` filters by it.
- `admin`: agent link and access settings on Users (with an Agent column), "Assigned to" on new orders, order details and the edit dialog, and a "My pay" link for agents.
- `admin`: an "Assigned to" column and filter on the orders list, for users with `orders.assign`.

### Changed

- Every read of orders, customers, exceptions, notes, reports, exports and agent statements is limited to the user's scope. A record outside it answers 404, and totals count only what the user may see.
- Order details and timelines show provider payments only with `commission.view_dealer`, and `/reports/summary` returns `paidAmountCents` as `null` without it. The dashboard hides that figure then.
- `/agent-pay/agents/:id` and its entries need `commission.view_own` instead of `payouts.view`. An agent's login can read only its own agent.
- `/agents` shows an agent's login only its own agent.
- A user who sees only some orders loses permissions that act on every order or agent: imports, audit log, users, business rules, reading agent pay, recording provider payments, rates and agent payments.
- `/agent-pay.csv` needs `payouts.view` as well as `reports.export`.
- Sending `confirmAgent` on an order needs `orders.reassign_agent`, so only an admin settles an agent-credit question.
- Orders and exceptions can be assigned only to people who can see them.
- Changing a user's agent or access settings ends their sessions, as a role change already did.
- `admin`: agent, source, product and assignee choices are built once per data change, so list columns no longer rebuild on every render.

### Upgrade

- Run `pnpm db:deploy` for migration `20261221055331_roles_and_scope`. It only adds columns, a table and permissions. Then run `pnpm db:seed`, which adds the Agent and Employee roles.
- Link the Super Admin's login to agent `KM` on the Users page if that agent should be credited to them.

## [0.9.1] - 2026-12-17

### Changed

- `admin`: removed the decorative traffic-light window dots from the sidebar header (`shell.tsx`), sign-in card (`sign-in.tsx`), and unused CSS color variables (`globals.css`), keeping `Sales CRM` on one clean single-line header.

## [0.9.0] - 2026-12-17

### Added

- `admin`: reusable macOS Liquid Glass `Drawer` (`components/ui/drawer.tsx`) and slide-over Quick-Look inspector drawers on `Orders`, `Commission` (`OrderQuickLook` with quick transitions and recent timeline), and `Exceptions` (`ExceptionQuickLook` with inline `Take` & `Settle`).
- `admin`: collapsible macOS icon sidebar (`⌘\` shortcut and header toggle persisted via `useSyncExternalStore`) in `Shell`, plus debounced CRM-wide `Orders` & `Customers` live search inside Spotlight (`⌘K`).
- `admin`: multi-row selection checkboxes and floating bulk action bars in `DataTable` supporting `Take selected` & `Settle selected` on `Exceptions` and `Record batch payments` (`BatchPaymentModal` with per-agent idempotency keys) on `Agent pay`.
- `admin`: interactive chart & table cross-filtering on `Dashboard` (`AgingChart` bucket clicks to `Commission`, `Daily` chart point clicks to filtered `Orders`, and `Breakdown` row clicks to filter by agent/source or drill into product orders).

### Changed

- `admin`: upgraded `DataTable` to keep column headers and inline filter funnels visible above empty filtered states, and added `J`/`K`/`Arrow`/`Enter`/`/` keyboard row navigation.

## [0.8.2] - 2026-12-17

### Fixed

- `admin`: added unconditional `overflow-hidden` and removed the overriding `border` utility on `Panel` (`page.tsx`) so embedded tables and footers clip cleanly inside `rounded-[22px]` glass corners with intact `--glass-border` specular rims.
- `admin`: eliminated horizontal overflow on the Dashboard `Breakdown` table (`dashboard.tsx`) using `initialDensity="compact"`, compact `Name` width, and a tighter `Paid rate` column, and converted Dashboard outcome/summary chips to matching `rounded-full` pills.

## [0.8.1] - 2026-12-17

### Changed

- `admin`: refined the UI into an Apple / macOS Liquid Glass theme (`globals.css`, `Shell`, `CommandPalette`, `Button`, `Dialog`, `Field`, `Panel`, `ViewportPage`, `DataTable`, `ColumnHeader`, `SignIn`, `Dashboard`, and Agent Pay KPI strips) with SF Pro system typography, Apple HIG System Blue palette and macOS ambient mesh backdrop, floating inset sidebar with decorative macOS window dots, Spotlight-style `⌘K` command modal, capsule pill buttons, and `NSSegmentedControl`-style pill controls across light and dark modes.

## [0.8.0] - 2026-12-17

### Added

- `admin`: global `⌘K` / `Ctrl+K` Quick-Jump Command Palette (`components/command-palette.tsx`) with permission-aware navigation and quick theme switching, launched from keyboard shortcut or sidebar/mobile triggers in `Shell`.

### Changed

- `admin`: full Glassmorphism UI and UX overhaul across `globals.css` (light/dark frosted glass tokens, dual-wire ambient mesh gradient backdrop, `prefers-reduced-transparency` fallback), `Shell` rail and user avatar footer, `Panel`/`Page`, `Button`, `Dialog`, `Field`, `Tag`/`Notice`, `FilterBar`, `Toaster`, `DataTable` frosted headers/rows/popovers/footers, `ColumnHeader`, `GridSkeletonOverlay`, `SignIn`, `Dashboard`, and Agent Pay KPI strips.

## [0.7.3] - 2026-12-17

### Changed

- `admin`: redesigned the full Dashboard page (`dashboard.tsx`) and `AgingChart` (`aging-chart.tsx`) with a permission-gated command header (`Export CSV`, `Import CSV`, `New order`), unified quick-preset filter ribbon (`7D`, `30D`, `90D`, `This month`, `Last month`, `YTD`) with date/agent/source controls, 6-KPI strip with period-over-period delta badges, a two-column hero row pairing a stacked Missing vs. Disputed overdue aging card (`60+ days` breakdown) with an order-to-payout conversion funnel and open-exceptions pulse, smoothed area daily trend chart with expandable totals table, and segmented `Breakdown` + clickable `Status mix` drill-down grids.

## [0.7.2] - 2026-12-17

### Added

- `admin`: SAP Fiori-inspired `IllustratedMessage` component (`components/ui/illustrated-message.tsx`) using CSS theme tokens, wired into `Empty`, `DataTable` error/filter-empty states, charts, and `not-found` / `error` pages with semantic vector illustrations (`no-data`, `no-filter-results`, `all-clear`, `error`, `not-found`, `no-chart-data`, `upload`) and action slots.
- `admin`: in-table loader states across initial skeleton loads (`GridSkeletonOverlay`), filter/page transitions (non-blocking centered scrim + spinner pill), background refetches (`Updating…`), and infinite scroll, plus spinner-backed `Loading` feedback.

## [0.7.1] - 2026-12-17

### Changed

- `admin`: redesigned the Agent pay workspace (`agent-pay.tsx`) into a full-viewport sticky-header grid layout (`ViewportPage` + `Panel` `fillHeight`) with a compact `MonthNavigator`, unified hairline payroll KPI strip (including net-due payout progress bar and loading skeletons), segmented table views (`All`, `Payable`, `Settled`, `Waiting` with infinite on-scroll pagination), status pills, filtered totals footer, and right-pinned quick `Pay` / `Adjust` modal actions.
- `admin`: harmonized the Agent rates (`agent-rates.tsx`) and Agent statement (`agent-statement.tsx`) views with segmented rate filters, controlled modals, interactive month-selection KPI strip, and fixed `maxHeight="max-h-[32rem]"` scroll containment on the statement entries table.
- `admin`: added portal-safe `onRowClick` guards and a pinned `renderFooter` summary slot to `DataTable`.

## [0.7.0] - 2026-12-17

### Added

- Agent pay. Set what each agent earns per product, with a default rate card and start dates (`agent_rates`). An order earns at the rates in force on its install date, in the month it was installed. A provider clawback takes the amount back in the month it is recorded. Payments to agents and adjustments with a reason are recorded in an append-only ledger (`agent_ledger`).
- `admin`: Agent pay page (each agent's month: brought forward, earned, clawed back, adjustments, paid, payable; CSV export), an agent statement with 12 months, a chart and every entry, and an Agent rates page.
- `api`: `/agent-rates`, `/agent-pay`, `/agent-pay/agents/:id`, its entries, payments and adjustments, `/agent-pay/waiting` and `/agent-pay.csv`. The worker posts earned amounts and clawbacks.
- Permissions `commission.rates` (Super Admin) and `commission.pay` (Super Admin, Admin, Finance). The migration adds them to existing roles.
- Business rule "When the provider claws an order back, the agent's pay for it is taken back / kept".

### Upgrade

- Run `pnpm db:deploy` for migration `20261217081956_agent_pay`. It only adds tables and permissions.

## [0.6.0] - 2026-12-17

### Added

- `admin`: on-scroll infinite pagination (`useInfiniteApi` and `usePaginatedApi` with cursor deduplication and automatic scroll reset on filter/sort changes) across Orders, Commission, Exceptions, Customers, Imports, Import rows, Users, and Audit log, paired with a `Scroll | Pages` toggle and `Load more` fallback in `DataTable`'s pinned footer.

## [0.5.1] - 2026-12-17

### Changed

- `admin`: moved page and section titles, subtitles, and primary actions directly inside `DataTable` toolbar headers (`titleAs="h1"` on primary list views), locked full-page table views to device viewport height (`ViewportPage` + `Panel` `fillHeight`) with pinned toolbars, sticky solid `<thead>` headers, pinned pagination footers, and internal row scrolling, and fixed numeric column header sort/funnel alignment.

## [0.5.0] - 2026-12-17

### Added

- `admin`: AG Grid-style `DataTable` architecture (`components/grid/*`) featuring per-column inline header funnel popovers (`text`, `number`, `singleSelect`, `multiSelect`, `dateRange`, and custom dual-field popovers), Quartz-style 40px headers with vertical separators and `▲`/`▼`/`⇅` sort indicators, right-pinned sticky `Actions` column, active-row & click-to-open navigation, staggered skeleton loading overlay, unified toolbar with segmented views and `Filters` popover, and a full `Column Settings` modal (search, drag-and-drop & keyboard reorder, lock indicators, `Select All`, and confirmed `Reset to Default`) with PII-free `localStorage` persistence keyed by `gridId` and `columnSchemaHash`.
- `admin`: wired inline column header funnels across Orders, Commission, Exceptions, Customers, Imports, Users, Team, Products, Audit log, Dashboard tables, and Business rules.

## [0.4.1] - 2026-12-17

### Changed

- `ADMIN_ORIGIN` accepts several addresses separated by commas, such as the LAN address and `http://localhost:3000`.

## [0.4.0] - 2026-12-17

### Added

- `admin`: shared AgGrid-style `DataTable` capabilities across every table view (column sorting, quick filter, per-column faceted/text filters, column visibility selector, row density toggle, column resizing, sticky headers, server sort/page-size controls, skeleton loading, and stale-data error banners).
- `admin`: shared `FilterBar` and `DateRangePresets` exposing all contract-supported filters across Orders, Commission, Dashboard (`agentId`, `sourceId`, `statusCounts` mix), Exceptions (`severity`, `assigneeId`, `orderId`), Imports, Users (`active`), and Audit log (`entityId`, `actorId`), with removable active filter chips.
- `admin`: page breadcrumbs (`Page` `back` link), navigation group headers and brand mark in `Shell`, `useDebouncedValue` + `AbortSignal` request cancellation, per-request `readSession` deduplication, and in-place ECharts option updates.

## [0.3.1] - 2026-12-17

### Added

- `run.sh`: builds and runs the API, worker and admin together in one terminal. Ctrl+C stops all three. `./run.sh dev` runs development mode, and `--no-build` starts the last build. New optional setting `ADMIN_PORT`.

## [0.3.0] - 2026-12-15

### Added

- `@crm/contracts`: one definition of each endpoint, shared by the API, the admin and the documentation.
- `api`: sign-in with two-factor, roles and permissions, orders, customers, payouts, exceptions, CSV import with preview and undo, reports, business rules, users, audit log, health checks and metrics. A worker runs imports and the nightly checks.
- `admin`: dashboard, orders, customers, commission, exceptions, imports, reference data, business rules, users and audit log, in light and dark, for desktop and phone.
- `docs/api`, generated by `pnpm docs:api`, and `docs/DEPLOYMENT.md` with files for systemd and Nginx in `infra`.
- `pnpm db:backup`, `pnpm create-admin`, `pnpm dev` and a browser test, `pnpm test:e2e`.

### Changed

- An import never moves an order back to an earlier status.
- An import needs a column for the payout status.

### Fixed

- `pnpm db:seed` runs from the built package.
- MySQL triggers are stored in a form that `mysqldump` files can restore.

## [0.2.0] - 2026-12-15

### Added

- MySQL 8.4 support. The scheme of `DATABASE_URL` selects PostgreSQL or MySQL for a deployment.
- Database tests run on both engines and check that migrations match the schema.

### Changed

- Prisma schema and migrations moved to `packages/db/prisma/postgresql` and `packages/db/prisma/mysql`.
- All transactions use `READ COMMITTED`.

### Fixed

- `pnpm db:seed` finds `.env` from any working directory.

## [0.1.0] - 2026-12-15

### Added

- pnpm and Turborepo workspace with strict TypeScript, ESLint and Prettier.
- `@crm/domain`: service and commission lifecycles, versioned business policy, normalizers, legacy payout mapping and reconciliation rules R1 to R6 and R8.
- `@crm/db`: PostgreSQL schema, first migration, append-only history, soft-delete protection and seed data.
