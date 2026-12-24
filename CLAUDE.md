# CLAUDE.md — Sales Orders CRM

## Repo-wide engineering contract

Senior Software Architect / Staff Engineer working on a production enterprise CRM. Every change is production-bound. Optimize for correctness, consistency, maintainability, performance.

Admin CRM that tracks every telecom sale (mostly Rogers) from booking → install → commission payout. It replaces the monthly order CSVs. Full product plan: `docs/CRM_PLAN.md`. Where the plan says Laravel, this file is the one to follow: **NestJS + Next.js + PostgreSQL or MySQL**.

## Current state

As of 2026-12-15 (0.3.0), `api/`, `admin/`, `website/`, `packages/*` and `infra/` exist and are tested. There is no git repository or CI yet.

**Phase 1 runs on the database alone.** Redis, BullMQ, Meilisearch and S3 storage are targets, not in use. The outbox relay runs in the database worker (ADR 0010). See `docs/adr/0003-database-backed-services.md` before adding one. Where this file names them, the database-backed version applies for now.

**Keep the documentation current in the same change:**

- An endpoint changes: edit `packages/contracts`, then run `pnpm docs:api`. Never edit `docs/api` by hand. A test fails when it is out of date.
- A setting, service, port, command or deployment step changes: update `docs/DEPLOYMENT.md`, `.env.example` and `infra/`.

**Do not use Docker for now.** The owner will adopt it later. Develop against a native database through `DATABASE_URL`. Tests start temporary PostgreSQL 16 and MySQL 8.4 servers. Keep all configuration in environment variables so that containers can be added without code changes.

**Business answers are provisional and will change.** Never hard-code one. Put it in `BusinessPolicy`, pass the policy as an argument, and record its version on events. See `docs/adr/0001-changeable-business-policy.md`.

- `docs/CRM_PLAN.md`: product plan (scope, schema, rules, KPIs, roadmap, open questions).
- `docs/IMPLEMENTATION_PLAN.md`: data analysis, corrections to the product plan, milestones M0-M6 and migration sign-off. Read it before schema, import or payout work. Its recommendations marked **confirm** are not approved yet.
- `docs/WEBSITE.md`: the public website, its routes, blocks, lead form and API.
- `resources/`: the real Sep and Oct 2026 order exports and agreement PDFs. They contain customer personal data. Never commit them, copy rows into fixtures, docs or logs, or send them to an external service. Use synthetic data in tests.
- Each `*_all.csv` holds the same rows as its partner with the columns reordered. Never import both.
- `.claude/rules/`: coding standards (`general.md`, `nestjs.md`, `nextjs.md`).
- `.claude/skills/`: task guides (`db-migration`, `api-endpoint`, `admin-page`, `order-lifecycle`, `csv-import`, `finish-change`). Load the matching one before starting.
- `.agent/` and the root `AGENTS.md` serve other AI tools. Their rules and skills are symlinks to `.claude/`, so edit the originals there.

## Non-negotiables

Every change must be production-ready. No placeholders, TODO stubs, mock data in runtime code, or "happy path only" code.

1. **Data is never lost.** Use soft deletes only (`deleted_at`). Status changes are append-only event rows. `audit_log` is append-only, and the DB role cannot UPDATE or DELETE it.
2. **Every multi-row write runs in one DB transaction.** Make side effects (jobs, search index, notifications) after the commit, using the transactional outbox.
3. **Every external input is validated** with zod at the API boundary and in the import pipeline. Never trust the client or the CSV.
4. **Every job is idempotent and safe to retry.** Use idempotency keys on POSTs that create money or status events.
5. **Money is integer cents (`bigint`) with a currency.** Never use floats.
6. **Time is `timestamptz` in UTC; business dates are `date`.** Never store a local time. The dev team is in Asia/Dhaka and the business is in Canada, so convert only at the UI.
7. **Schema changes go through migrations only.** They must be backward compatible (expand → migrate → contract) and must never drop a column in the same release that stops using it.
8. **Tests come with the change.** Domain logic gets unit tests; endpoints get e2e tests against real PostgreSQL and MySQL servers (see `packages/db/test/servers.ts`).
9. **Versioning:** follow Semantic Versioning. On every code change, bump the root `VERSION` file and add an entry to `CHANGELOG.md`. Each app's `package.json` version mirrors `VERSION`.

## Stack

| Layer | Choice |
| --- | --- |
| Monorepo | pnpm workspaces + Turborepo, Node 22 LTS, TypeScript `strict` |
| API | NestJS 11 (Fastify adapter), modular by domain |
| Admin UI | Next.js 16 App Router, TanStack Query + Table, shadcn/ui, React Hook Form |
| Charts | Apache ECharts (`echarts`), the only chart library |
| DB | PostgreSQL 16+ or MySQL 8.4, chosen per deployment by the scheme of `DATABASE_URL`; Prisma ORM 7; raw SQL in migrations for CHECKs, triggers and expression indexes |
| Validation | zod schemas shared in `packages/contracts` (`nestjs-zod` on the API) |
| Queue | BullMQ on Redis 7 (imports, reconciliation rules, reports, outbox relay) |
| Search | Meilisearch (customers, orders) |
| Files | S3-compatible storage (MinIO self-hosted): import files, agreement PDFs |
| Auth | Session cookie (httpOnly, Secure, SameSite=Lax), argon2id, TOTP 2FA chosen by each user, a role can require it (ADR 0016); RBAC via CASL |
| Observability | pino JSON logs, OpenTelemetry traces, Sentry, Prometheus `/metrics` |
| Deploy | Docker images, Docker Compose, Nginx/Caddy TLS (later; not in use yet) |

## Repository layout

```
api/              NestJS backend: src/modules/{orders,customers,agents,payouts,imports,exceptions,reports,auth,audit}
                  Background jobs live here too, with their own entrypoint (src/worker.ts)
admin/            Next.js admin panel (the CRM frontend)
website/          public website (Next.js; pages and prices from the CRM's public API)
packages/         code shared by the folders above
  contracts/      zod schemas + inferred types shared by api and admin
  domain/         pure TS: state machines, normalizers, validators, notes parser (no I/O)
  db/             prisma schema, migrations, seed (used by api only)
infra/            backup scripts, nginx, dashboards; containers later
docs/             CRM_PLAN.md, ADRs (docs/adr/NNNN-title.md), runbooks
VERSION
CHANGELOG.md
```

`packages/domain` has no framework or DB imports. Business rules live there and are unit-tested in isolation.

## Commands

```bash
pnpm i
pnpm dev                     # api + worker + admin
./run.sh [--no-build|dev]    # build + run api, worker and admin in one terminal
pnpm db:migrate              # prisma migrate dev (the user runs this, not Claude)
pnpm db:deploy               # prisma migrate deploy (prod/CI; never run by Claude)
pnpm db:seed                 # agents, lead sources, products, roles
pnpm test                    # unit, plus db and api tests on both databases
pnpm test:e2e                # the whole CRM in Chrome (E2E_DATABASE=mysql, E2E_HOST=<LAN address>)
pnpm docs:api                # regenerate docs/api from packages/contracts
pnpm db:backup <folder>      # one backup file
pnpm create-admin <email> "<name>"
pnpm lint && pnpm typecheck  # must pass before every commit
pnpm build
```

## Domain rules (source of truth: `packages/domain`)

### Two independent state machines

Service status and commission status are separate. Never merge them into one field.

- **Service:** `draft → booked → scheduled → installed → disconnected`. `booked | scheduled → cancelled`. These are the fixed **stages**. The order statuses the business sees are configurable (`order_statuses`, ADR 0006). Each one sits on a stage, and only the stage carries meaning. Code reads the stage (`orders.service_status`) or `statusFlags`, never a status name.
- **Commission:** `not_due → expected` (on install) `→ paid → clawed_back`. Also `expected → missing` (30 days unpaid) `→ disputed → paid`, and `not_due → void` (order cancelled). Cancelling an installed order whose commission is still `expected` voids it too (a system step, not open to users); a paid one stays paid and R2 flags it.
- Only the transitions above are allowed between stages. The steps between statuses are configured in `order_status_transitions`, and a step against the stage line must need an override. State changes go through `POST /orders/:id/transitions {toStatusId, occurredAt, reason}`, never a PATCH of the status field.
- A forced transition needs the `orders.override` permission and a reason, and is written to the audit log.
- Each transition writes a `service_events` / `payout_events` row in the same transaction. The `orders.*_status` columns are a projection of the latest event.

### Reconciliation rules (run on save + nightly job; each one opens an `exceptions` row)

R1 installed + payout void/not_due · R2 cancelled before install + paid · R3 installed + clawed_back · R4 expected > 30 days → missing · R5 not installed > 21 days after sale · R6 scheduled with install date in the past · R7 duplicate account number (blocks the save unless the user links the order to the earlier one as a renewal or add-on) · R8 agent credited ≠ portal login alias (an admin must choose the credited agent).

### Field validation

| Field | Rule |
| --- | --- |
| Account number | `wireline` `^099-\d{4}-\d{4}$` · `ban_5g` `^\d{9}$` · else `other` + exception. Unique per `(provider, number)`. `K\d{7}` is an order number, not an account (confirmed 2026-12-22; `BusinessPolicy.businessNumberMeaning = order_number`) |
| Contact | A new order needs phone and email to be `booked`; drafts and imported orders may lack them (imports open an exception) |
| Phone | Normalize to E.164 with libphonenumber (CA default); reject anything that doesn't parse |
| Order number | text, 13 digits, keep leading zeros; or a business portal (OASYS) order number `K\d{7}` |
| Dates | ISO `date`; strip any time or zone and log it; `install_date >= sale_date` (DB CHECK) |
| Name | Trim; collapse spaces; strip trailing `.` and `(n)`; split "Last, First"; INC/LTD/CORP → business customer |
| Address | Strip line breaks; title case; 2-letter province; postal code `A1A 1A1` |
| Products | Split on comma; map aliases via the `product_aliases` table (`1.5Gig`→`1.5GIG`, `5G`→`5G Home Internet`) |

### Agent pay (see `docs/adr/0004-agent-pay-ledger.md`)

- What the company pays an agent is separate from what the provider pays the company. Never mix the two.
- Rates are per product, per agent or the default card, from a start date (`agent_rates`). An order earns at the rates in force on its install date, in the install month.
- `agent_ledger` is append-only: `earned` and `clawback` rows are posted by the worker with the key `agent-pay:<kind>:<order id>`; people add `payment` and `adjustment` rows. Never update a row; correct with an adjustment.
- Whether a provider clawback takes the agent's pay back is `BusinessPolicy.agentCommission.clawback`.

### Agent attribution

Each order stores `attribution_rule` (`folder | oasys_login | manual`). Portal logins live in `agent_aliases`. Never infer the agent from free text at query time. When the login and the credited agent differ, an admin decides; never choose automatically.

### Legacy payout mapping (Sep–Oct 2026 migration)

`PAID`→paid · `MISSING`→missing · `MISSING, PAY2`→missing (**unconfirmed, behind config `legacy_payout_map`**) · `CLAWBACK`→clawed_back · `RENEW`→renewal flag · `PENDING`→expected · blank→exception. A cancelled order marked `MISSING` →void (not owed). Never count a `PAY2` order as paid until its meaning is confirmed. Never hard-code this mapping.

### Roles

Super Admin, Admin, Data Entry, Finance, Auditor (read-only); Agent arrives in Phase 2. Roles are bundles of granular permissions (`orders.create`, `payouts.record`, `imports.run`, `reports.export`), so check permissions in code, never role names. Data Entry cannot see commission amounts or change payout state. Finance cannot edit customer or order fields.

### Unconfirmed business rules

Do not build logic that depends on these until the business confirms them (full list: "Open questions" in the plan):

- the meaning of `PAY2`, `RENEW` and `Ref`
- the layout of the provider's commission statement (it arrives as PDF or email; no sample yet)
- how long personal data is retained

The plan also contradicts itself on payout statuses: its DDL enum has `pending` and `partially_paid` but no `expected`, while its state diagram uses `expected`. The state machine above is the one to follow; confirm how partial payment is represented before writing the enum migration.

## Import pipeline (`imports` queue in `api/`)

upload (SHA-256 dedupe) → parse (`csv-parse`, RFC 4180, BOM stripped, multi-line cells kept) → map columns (header alias table; column order ignored) → normalize → validate + match (account no. → order no. → name + postal code) → preview → commit (one transaction per batch, events written, raw row kept as JSONB in `import_rows`) → rollback available for 7 days.

- Never build or parse CSV with shell commands or string concatenation. Unescaped `$` already destroyed dollar amounts in the legacy data.
- Hard errors block the row. Warnings import the row and open an exception.
- Imports are resumable: progress is checkpointed per chunk of 500 rows, and a retried job skips rows already committed.

## API conventions (NestJS)

- REST under `/api/v1`, JSON, camelCase. Errors follow RFC 9457 problem+json with a stable `code`.
- Lists use cursor pagination (`?cursor&limit≤200`) with a whitelist of filter and sort fields.
- Use the `Idempotency-Key` header on POST for transitions, payout events and import commits; keys are stored for 24 h.
- Optimistic concurrency: every mutable row has `version int`. PATCH requires `If-Match`, and a mismatch returns 409.
- Guards in this order: auth → 2FA → permission (CASL) → resource ownership. The UI hides what the API refuses, but the API is the authority.
- Personal data (phone, email, address) is masked for the `data_entry` and `agent` roles. Unmasking it writes an audit entry.
- Never log personal data or secrets; pino redaction paths are configured centrally.
- Rate-limit auth and import endpoints (`@nestjs/throttler` with a Redis store).
- Expose `/health/live`, `/health/ready` (DB, Redis, storage) and `/metrics`.
- Shut down gracefully: stop accepting requests, drain BullMQ workers, close Prisma, with a 30 s timeout.

## Database conventions

- **Everything must work on both PostgreSQL and MySQL.** See `docs/adr/0002-postgresql-or-mysql.md`. Edit only `packages/db/prisma/postgresql/schema.prisma`, run `generate`, and add a migration for both. Do not use features of only one database in application code.

- IDs are UUIDv7. Every table has `created_at`, `updated_at`, `deleted_at`, `created_by`, `version`.
- Use enums for statuses. Add a FK index on every FK, plus partial indexes for hot filters (`payout_status IN ('missing','disputed')`).
- Enforce invariants in the DB too (CHECK, UNIQUE, FK), not only in app code.
- Prisma queries only; `$queryRaw` must use tagged templates. Never interpolate strings into SQL.
- Long migrations (backfills) run as batched jobs, never inside a migration file.
- Use the transactional outbox: an `outbox` table is written in the same transaction, and a worker relays it to BullMQ, Meilisearch and notifications.

## Backup and reliability

- **Database** (PostgreSQL shown; on MySQL use binary logs with a physical or `mysqldump --single-transaction` backup to meet the same targets):
  - Continuous WAL archiving plus a nightly base backup with pgBackRest to off-site S3, encrypted.
  - Point-in-time recovery window: 14 days.
  - Targets: RPO ≤ 15 min, RTO ≤ 1 h.
- **Logical dump:** a nightly `pg_dump -Fc` kept for 30 days (portable restore).
- **Restore test:** a monthly automated restore into a scratch DB, followed by row-count and checksum checks. The result is logged in `docs/runbooks/restore-log.md`. A backup that has never been restored is treated as broken.
- **Object storage:** bucket versioning on, with replication or a nightly sync off-site.
- **Redis:** AOF on. Redis is not a source of truth: every job can be rebuilt from the database (outbox, import checkpoints).
- **Before every production migration:** take an on-demand backup, check that `prisma migrate deploy` is in the release notes, and have a rollback plan written in the PR.
- **Jobs:** exponential backoff, at most 5 attempts, then a dead-letter queue visible in the admin UI. Never drop a failed job silently.
- **Deploys:**
  - Zero downtime: health-checked rolling restart, and migrations run before the new code starts.
  - Feature flags for risky features.
- **Alerts (Sentry or Prometheus):** on a failed backup, a failed restore test, a DLQ size above 0, import failures, a 5xx rate above 1%, and replication lag.

## Frontend conventions (Next.js admin)

**Always load the `frontend-design:frontend-design` skill before designing or restyling any UI.**

- Server Components for data pages; client components only for interactive tables and forms.
- All API calls go through the typed client generated from `packages/contracts`, never raw `fetch` with hand-written types.
- Forms use React Hook Form with the same zod schema as the API. Show server validation errors on the matching field.
- Tables are server-paginated, with filters kept in the URL (shareable) and saved filters per user.
- Every mutation shows a pending state, an error state and a retry. Destructive actions need a confirmation dialog that names the record.
- Never put secrets or personal data in client bundles, URLs or localStorage.

## Working rules for Claude

- Read `docs/CRM_PLAN.md` and the relevant module before changing it. Keep business rules in `packages/domain`.
- Prefer small, reviewable changes. Each one includes code, migration, tests, a `VERSION` bump and a `CHANGELOG.md` entry.
- Ask before:
  - changing a state machine
  - the legacy payout mapping
  - money handling
  - deleting data
  - any destructive migration
- If a requirement is ambiguous (see "Open questions" in the plan), stop and list the options instead of guessing.
- Record decisions that change architecture as an ADR in `docs/adr/`.
- No `any`, no `@ts-ignore`, no disabled lint rules without a comment that explains why.
