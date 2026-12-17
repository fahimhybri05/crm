# Sales Orders CRM — Product & Technical Plan

Dec 15, 2026 @Fahim

## Executive summary

The CRM replaces the monthly order CSVs (625 orders across Sep–Oct 2026) with one admin system that tracks every Rogers sale from booking to install to commission payout. Phase 1 ships in about 10 weeks: orders, customers, agents, two separate lifecycles (service and commission), a validated CSV import, and an admin dashboard.

The current spreadsheets mix two lifecycles in one row, store structured data in free-text Notes, and drift in schema month to month. That is why 73 orders sit in a MISSING payout state with no aging, and why 12 installed orders show a cancelled payout with no explanation.

### Goals

| # | Goal | Measure of success |
| --- | --- | --- |
| G1 | One source of truth for every order | 100% of Sep–Oct rows migrated; spreadsheets retired for new orders |
| G2 | Recover missing commission | Every MISSING payout has an owner, an age and a dispute action; aging > 30 days trends to zero |
| G3 | Clean data at entry | Import rejects or queues every row that fails validation; zero free-text structured fields |
| G4 | Correct agent attribution | Every order credited by an explicit rule, with login aliases recorded |
| G5 | Admin visibility | Daily dashboard of sales, installs, payouts and clawbacks by agent, source and plan |

### Non-goals for Phase 1

- Agent-facing mobile app or self-service portal (Phase 2).
- Direct integration with the Rogers OASYS portal (Phase 3, depends on API access).
- Payroll export to an accounting system (Phase 2).

## Current state: what the order data shows

The four uploaded CSVs are two datasets: each `_all.csv` holds the same rows as its partner with columns in alphabetical order. September has 330 orders in 15 columns; October has 295 orders in 11 columns.

| Metric | Sep 2026 | Oct 2026 |
| --- | --- | --- |
| Orders | 330 | 295 |
| Installed / Cancelled / Scheduled | 297 / 33 / 0 | 259 / 34 / 2 |
| Commission PAID | 248 (75%) | 231 (78%) |
| Any MISSING payout | 41 | 32 |
| Clawbacks | 9 | 3 |
| PAID rate, Sales call vs Facebook | 78% vs 70% | 86% vs 71% |

Other facts that shape the design: SAIFUL books 86% of orders (535 of 625); median sale-to-install is 3 days, worst 36; Alberta (259) and BC (207) dominate; about 17% of orders carry an add-on.

### Data problems the CRM must solve

| # | Problem | Evidence | CRM response |
| --- | --- | --- | --- |
| 1 | Payout status holds several values | `MISSING, PAY2`, `CANCELLED, CLAWBACK`, `CLAWBACK, MISSING` | Payout ledger of dated events, not one enum |
| 2 | Service and payout contradict | 12 Installed + CANCELLED payout; 13 Cancelled + MISSING | Two state machines plus reconciliation rules |
| 3 | Schema drift | Oct dropped Phone, Email, Order Number, Ref; PAY STATUS renamed Property | Fixed schema; import maps column aliases |
| 4 | Five account-number formats | `099-XXXX-XXXX`, `K#######`, 9-digit BAN, 10-digit, `014-`/`031-`/`039-` | Account type field with per-type validation |
| 5 | Broken late-Sep import | 91 rows from Sep 21 without order/phone/email; 70 names with `(1)` suffix | Required-field rules; name normalization |
| 6 | Shell expansion ate dollar amounts | `$600` became `00`, `$99` became `9` in 13 Oct notes | Safe ingest; credits as typed fields |
| 7 | Agent credit differs from portal login | "OASYS login Farhan but SAIFUL per folder rule"; ABED missing from dropdown | Agent aliases and an attribution rule |
| 8 | Import questions stored in Notes | "source set to FACEBOOK, correct if wrong" | Exception queue with assignee |
| 9 | Structured data in Notes | Business onboarding form, 5G device, wireless number, credits | Typed fields for business, device, promotion |
| 10 | Format noise | 241 multi-line fields, 240 all-caps addresses, 10 phone formats, a time zone in a date | Normalizers at import and on save |

## Scope, users and roles

Phase 1 serves the back office: admins who log sales, chase installs and reconcile commission. Agents get read-only views of their own orders in Phase 2.

### Roles and permissions

| Role | Who | Can do | Cannot do |
| --- | --- | --- | --- |
| Super Admin | Owner | Everything, incl. users, roles, commission rates, data purge | — |
| Admin | Back-office leads | Create/edit orders, run imports, resolve exceptions, record payouts, see all reports | Manage users, change rate cards |
| Data Entry | Operators | Create orders, edit own drafts, upload import files | Change payout state, delete, see commission amounts |
| Finance | Payout reconciler | Record payout, clawback, dispute; export payout reports | Edit customer or order fields |
| Agent (Phase 2) | Sales agents | View own orders, payouts and KPIs | See other agents, edit anything |
| Auditor | Read-only | View everything incl. audit log | Any write |

Permissions are granular (`orders.create`, `payouts.record`, `imports.run`, `reports.export`), and roles are bundles of them, so a new role needs no code change.

### In scope for Phase 1

- Orders, customers (person and business), addresses, accounts, products.
- Service lifecycle and commission lifecycle with full history.
- Agent register with aliases and attribution rules; lead sources.
- CSV import with validation, preview, exception queue and one-time migration of Sep–Oct.
- Admin dashboard, list views with saved filters, CSV/XLSX export.
- Audit log on every change; soft delete only.

### Out of scope for Phase 1

- Commission rate cards and automatic payout calculation (Phase 2; Phase 1 records amounts as entered). Agent pay rates per product moved into Phase 1 on 2026-12-17; see `docs/adr/0004-agent-pay-ledger.md`.
- Agent portal, notifications, OASYS integration, PDF agreement parsing (Phase 2–3).

## Domain model and database schema

The model splits one spreadsheet row into a customer, an order, its lines, a provider account, and two event histories. Every table carries `id` (UUIDv7), `created_at`, `updated_at`, `deleted_at` and `created_by`.

### Entities

| Entity | Purpose | Key fields | Source in CSV |
| --- | --- | --- | --- |
| `customers` | Person or business buying service | type (person, business), first/last or legal name, phone (E.164), email, dedupe\_key | Name, Phone, Email, Notes |
| `business_profiles` | Extra data for business customers | legal\_name, contact\_name, billing\_address\_id, signing\_authority, previous\_provider | Notes (Icon Rocklear form) |
| `addresses` | Service and billing addresses | unit, street, city, province, postal\_code, raw\_text, geocoded\_at | Address |
| `orders` | One sale | customer\_id, agent\_id, source\_id, sale\_date, install\_date, service\_status, payout\_status, provider, order\_number, ref\_flag | Sale Date, Install Date, Status, Order Number, Ref |
| `order_lines` | Base plan + add-ons | order\_id, product\_id, qty, monthly\_price, is\_base | Products |
| `products` | Catalog | code, name, category (internet, tv, security, phone, 5g, business), speed\_mbps, active | Products tokens |
| `accounts` | Provider account | number, number\_type (wireline, business, ban\_5g, other), provider | Account Number |
| `devices` | 5G gateway, TV boxes | order\_id, model, rental, wireless\_number, shipped\_via, tracking | Notes |
| `promotions` | Credits and discounts | order\_id, kind (activation\_credit, install\_waived, discount), amount\_cents, term\_months | Notes |
| `agents` | Sales agents | code (SAIFUL), display\_name, active, team | Agent |
| `agent_aliases` | Portal logins mapped to agents | agent\_id, system (oasys, folder), alias | Notes |
| `lead_sources` | Facebook, Sales call, Referral | code, name, active | Source |
| `service_events` | Service status history | order\_id, from\_status, to\_status, occurred\_at, reason | derived |
| `payout_events` | Commission ledger | order\_id, kind, amount\_cents, period, reference, occurred\_at | PAY STATUS / Property |
| `imports` / `import_rows` | Batch upload + per-row result | file\_hash, mapping, status; raw\_json, errors, resolved\_by | the CSV itself |
| `exceptions` | Review queue | entity, entity\_id, rule\_code, severity, assignee\_id, status | import notes |
| `notes` | Free text, human only | notable\_type, notable\_id, body, author\_id | Notes (residual) |
| `audit_log` | Every write | actor\_id, entity, entity\_id, diff\_json, ip, at | — |

### Core DDL (PostgreSQL 16)

```sql
CREATE TYPE service_status AS ENUM ('draft','booked','scheduled','installed','cancelled','disconnected');
CREATE TYPE payout_status  AS ENUM ('not_due','pending','paid','partially_paid','missing','disputed','clawed_back','void');
CREATE TYPE account_type   AS ENUM ('wireline','business','ban_5g','other');

CREATE TABLE orders (
  id              uuid PRIMARY KEY,
  customer_id     uuid NOT NULL REFERENCES customers(id),
  service_address_id uuid REFERENCES addresses(id),
  account_id      uuid REFERENCES accounts(id),
  agent_id        uuid NOT NULL REFERENCES agents(id),
  source_id       uuid NOT NULL REFERENCES lead_sources(id),
  provider        text NOT NULL DEFAULT 'rogers',
  order_number    text,
  sale_date       date NOT NULL,
  install_date    date,
  service_status  service_status NOT NULL DEFAULT 'booked',
  payout_status   payout_status  NOT NULL DEFAULT 'not_due',
  is_renewal      boolean NOT NULL DEFAULT false,
  ref_flag        boolean,
  attribution_rule text,           -- 'folder', 'oasys_login', 'manual'
  import_row_id   uuid REFERENCES import_rows(id),
  CHECK (install_date IS NULL OR install_date >= sale_date)
);

CREATE TABLE accounts (
  id          uuid PRIMARY KEY,
  number      text NOT NULL,
  number_type account_type NOT NULL,
  provider    text NOT NULL DEFAULT 'rogers',
  UNIQUE (provider, number)
);

CREATE TABLE payout_events (
  id           uuid PRIMARY KEY,
  order_id     uuid NOT NULL REFERENCES orders(id),
  kind         text NOT NULL,   -- expected, paid, pay2, missing_flagged, disputed, clawback, renew, void
  amount_cents bigint,          -- negative for clawback
  pay_period   date,
  reference    text,
  occurred_at  timestamptz NOT NULL,
  created_by   uuid NOT NULL
);
CREATE INDEX ON orders (sale_date);
CREATE INDEX ON orders (agent_id, sale_date);
CREATE INDEX ON orders (payout_status) WHERE payout_status IN ('missing','disputed');
```

### Validation rules per field

| Field | Rule |
| --- | --- |
| Account number | wireline `^099-\d{4}-\d{4}$`; business `^K\d{7}$`; 5G BAN `^\d{9}$`; anything else = `other` + exception |
| Phone | Parse to E.164 (+1, 10 digits); reject 9 or 13 digits; reject values with letters |
| Email | RFC 5322 lite; a value that parses as an address or phone goes to an exception |
| Order number | 13 digits, leading zeros kept, stored as text |
| Dates | ISO date only; time and time zone stripped and logged; install ≥ sale |
| Name | Trim, collapse whitespace, strip trailing `.` and `(n)`; split “Last, First”; no comma + company suffix (INC, LTD) = business |
| Address | Strip line breaks; title case; province from a 2-letter code; postal code `A1A 1A1` |
| Products | Tokenize on comma; map aliases (`1.5Gig` → `1.5GIG`, `5G` → `5G Home Internet`, `STROM-READY` → `STORM-READY`?) |

## State machines and reconciliation rules

Service and commission are tracked as two independent state machines, joined by rules. Installing an order moves its commission from Not due to Expected; nothing else couples them automatically.

```mermaid
stateDiagram-v2
    direction LR
    state "Service lifecycle" as Service {
        [*] --> Draft
        Draft --> Booked: submitted
        Booked --> Scheduled: date set
        Scheduled --> Installed: tech done
        Installed --> Disconnected: churn
        Booked --> Cancelled: cancel
        Scheduled --> Cancelled: cancel
    }
    state "Commission lifecycle" as Commission {
        [*] --> NotDue
        NotDue --> Expected: on install
        NotDue --> Void: order cancelled
        Expected --> Paid: statement paid
        Expected --> Missing: 30 days unpaid
        Missing --> Disputed: dispute filed
        Disputed --> Paid: recovered
        Paid --> ClawedBack: churn
    }
```

*Installed and Paid are the goal states. Every transition writes a dated event row.*

A transition not drawn here is refused by the API. Admins with the `orders.override` permission can force one, with a mandatory reason that goes to the audit log.

### Reconciliation rules (run on save and nightly)

| Rule code | Condition | Action |
| --- | --- | --- |
| R1 | Service Installed + payout Void or Not due | Exception: payout never expected |
| R2 | Service Cancelled before install + payout Paid | Exception: expect clawback |
| R3 | Service Installed + payout Clawed back | Prompt: mark service Disconnected or record partial cancel |
| R4 | Payout Expected for more than 30 days | Auto-move to Missing; owner assigned |
| R5 | Install date more than 21 days after sale and not Installed | Exception: stalled install |
| R6 | Scheduled with install date in the past | Exception: confirm install or cancel |
| R7 | Two orders share an account number | Block save |
| R8 | Agent credited differs from portal login alias | Info flag; attribution rule shown on the order |

## Data import and migration pipeline

Every file goes through the same seven stages, and no row reaches `orders` without passing validation or an admin's explicit override. The pipeline runs as queued jobs, so a 1,000-row file never blocks the UI.

1. **Upload.** Store the original file in object storage with its SHA-256 hash; a hash already imported is refused as a duplicate file.
2. **Parse.** RFC 4180 CSV parser in the app (never a shell pipeline); UTF-8 with BOM stripped; quoted multi-line cells kept intact. This alone fixes the `$600` → `00` corruption.
3. **Map columns.** Header aliases resolve drift: `PAY STATUS` = `Property` = payout status; column order is ignored, so the `_all.csv` variants import identically. The saved mapping is reused next month.
4. **Normalize.** Apply the field rules in the schema section: names, phones, addresses, dates, product tokens, account type.
5. **Validate and match.**
   - Hard errors (block the row): no name, no sale date, unknown agent with no alias, install before sale.
   - Warnings (row imports, exception opens): missing account number, account format `other`, missing phone/email, status contradiction, agent credited by folder rule.
   - Match: account number first, then order number, then normalized name + address. A match updates the existing order and writes events; no match creates one.
6. **Preview.** Admin sees counts (new, updated, unchanged, warnings, errors) and a row-level diff before committing.
7. **Commit.** One database transaction per batch; each status change becomes a `service_events` / `payout_events` row; `import_rows` keeps the raw JSON for traceability. Rollback of a whole import is possible for 7 days.

### Notes parser

Notes are split into typed fields where a pattern is certain, and the remainder stays as a human note.

| Pattern in Notes | Becomes |
| --- | --- |
| `Business Internet 1500 (Ontario\|Atlantic)`, `Order K#######` | Product + region + order number |
| `$600 activation credit`, `pro install $99 waived`, `$69.99/mo`, `36-mo term` | `promotions` rows |
| `Nokia FastMile 5G GW rental`, `wireless # 7786690164` | `devices` row |
| `phone 4164541342`, `email mailto:…` | Customer phone / email (if empty) |
| `OASYS login Farhan but SAIFUL per folder rule` | `agent_aliases` + `attribution_rule = folder` |
| `source set to FACEBOOK, correct if wrong`, `logged Dec 9 from PDF` | Exception for review |
| `RENEWAL`, `ONLY PLUS TV CX`, `FRAUD ALERT` | `is_renewal` flag, partial-cancel event, fraud flag |

### One-time migration of Sep–Oct 2026

- Import September and October through the same pipeline; no hand-written SQL.
- Expected exceptions on first run: about 91 late-Sep rows missing contact data, 8 blank account numbers, 25 orders with a status contradiction, 13 notes with lost dollar amounts (re-enter from the agreements).
- Map legacy payout values to events: `PAID` → paid; `MISSING` → missing\_flagged; `MISSING, PAY2` → paid (first installment) + missing\_flagged (second); `CLAWBACK` → clawback; `RENEW` → renew; `PENDING` → pending; blank → exception. The `PAY2` mapping is an assumption until confirmed.
- Sign-off: row counts per month match (330 and 295), PAID counts match (248 and 231), and the exception queue is triaged.

## Admin features by module

Seven modules make up Phase 1. Each list view shares one table component: server-side pagination, column chooser, saved filters per user, bulk actions, and CSV/XLSX export of the current filter.

### 1. Orders

- List with filters: sale date range, install date range, agent, source, plan, add-on, province, service status, payout status, has exceptions.
- Order detail page: customer card, address, account, lines, devices, promotions, a timeline merging service events, payout events, notes and audit entries.
- Create order form with live validation (account format by type, phone, address autocomplete) and duplicate warning before save.
- Status actions as buttons that respect the state machine ("Mark installed", "Cancel", "Reschedule"); each asks for a date and an optional reason.
- Bulk actions: reassign agent, change source, mark installed, add to payout batch.

### 2. Customers

- Person and business customers; business adds legal name, contact, billing address, signing authority, previous provider.
- Duplicate detection on save and nightly: same phone, same email, or same normalized name + postal code. Merge tool keeps both histories.
- Customer page lists every order and account (e.g. both Gerry Rosolowski accounts in one place).

### 3. Agents and sources

- Agent register: code, display name, team, active flag, start date.
- Aliases per system (OASYS login, folder name) with one attribution rule per order: `folder`, `oasys_login` or `manual`, stored on the order.
- Lead sources as a managed list (Facebook, Sales call, Referral); new sources need no deploy.

### 4. Commission and payouts

- Payout ledger per order: expected, paid, PAY2, missing, disputed, clawback, renew; running balance.
- Reconciliation screen: upload the provider's commission statement (CSV), auto-match by account number, show matched / unmatched / amount mismatches, confirm in bulk.
- MISSING aging board: buckets 0–30, 31–60, 61–90, 90+ days since install, with owner and next action.
- Dispute workflow: open dispute, attach evidence (agreement PDF, install proof), record provider reference, close with outcome.
- Clawback register with reason and recovery from agent if policy requires.

### 5. Imports and exceptions

- Import wizard (upload → map → preview → commit) and import history with rollback.
- Exception queue: rule, severity, order link, assignee, status (open, in progress, resolved, ignored), SLA age.
- Rule catalog visible to admins, with a count of open exceptions per rule.

### 6. Dashboard and reports

Covered in the KPI section below.

### 7. Settings and administration

- Users, roles, permissions; 2FA mandatory for Admin and Finance.
- Product catalog with aliases and active flags.
- Holiday calendar and business-day settings for SLA calculation.
- Audit log viewer with filter by user, entity and date.

## KPIs, dashboards and reports

The dashboard answers three questions each morning: how much did we sell, how much got installed, and how much commission is still owed. Every KPI below is filterable by date range, agent, source, plan and province, and is computed from events, never from a typed status.

| KPI | Definition | Sep–Oct baseline |
| --- | --- | --- |
| Orders booked | Orders with sale\_date in period | 330 / 295 |
| Install rate | Installed ÷ booked (orders older than 14 days) | 90% / 88% |
| Cancel rate | Cancelled ÷ booked | 10% / 12% |
| Sale-to-install days | Median and p90 of install\_date − sale\_date | median 3, max 36 |
| PAID rate | Orders with a paid event ÷ installed | 75% / 78% of booked |
| Missing commission | Count and $ of orders in missing or disputed, by age bucket | 41 / 32 orders |
| Clawback rate | Clawback events ÷ paid orders, 90-day window | 9 / 3 orders |
| Add-on attach rate | Orders with ≥ 1 add-on ÷ orders | 18% / 17% |
| Plan mix | Share of 100M / 500M / 1G / 1.5G / 2G / 5G / business | 500M and 2G lead |
| Source conversion | PAID rate by lead source | Sales call 78–86%, Facebook 70–71% |
| Agent scorecard | Orders, installs, PAID rate, clawbacks, missing $ per agent | SAIFUL 86% of volume |
| Data quality | Open exceptions by rule and age | \~150 expected after migration |

### Dashboard layout

- Top row: stat tiles for orders, installs, PAID rate and missing commission, each with change vs the previous period.
- Daily orders line (booked vs installed) for the selected range.
- Payout funnel: booked → installed → expected → paid, with the drop-off at each stage.
- MISSING aging bars and the agent scorecard table.

### Standard reports (scheduled or on demand)

1. Monthly sales report per agent, the replacement for today's CSV.
2. Commission statement reconciliation report (matched, unmatched, mismatched amounts).
3. Missing commission dispute list for the provider.
4. Clawback report with reasons.
5. Data-quality report: exceptions opened and closed per week.

## Architecture, tech stack, API and security

The system is a Laravel API with a Next.js admin front end on PostgreSQL. It is a modular monolith: one deployable, with modules split by domain (Orders, Customers, Payouts, Imports, Reporting) so each can be pulled out later.

```mermaid
flowchart TB
    UI["Admin web app<br/>Next.js 15, TanStack Table, shadcn/ui"]
    API["Laravel 11 API<br/>REST + Sanctum, RBAC, validation, audit"]
    W["Queue workers (Horizon)<br/>imports, rules R1–R8, reports, scheduler"]
    PG[("PostgreSQL 16<br/>orders, events, audit")]
    R[("Redis<br/>queues, cache, locks")]
    S[("Object storage<br/>import files, PDFs")]
    M[("Meilisearch<br/>search index")]
    UI -- HTTPS JSON --> API
    API -- jobs --> W
    API --> PG
    API --> R
    W --> S
    W --> M
    W -.-> PG
    W -.-> R
```

*Workers share PostgreSQL and Redis with the API (dotted lines).*

Imports, reconciliation rules and report generation run as queued jobs, so the admin UI stays responsive during a large upload.

### Tech stack

| Layer | Choice | Why |
| --- | --- | --- |
| API | Laravel 11, PHP 8.3 | Mature queues, policies, validation; team already uses it |
| Admin UI | Next.js 15 (App Router), TypeScript, TanStack Table + Query, shadcn/ui | Fast data grids, typed API client |
| Database | PostgreSQL 16 | Enums, partial indexes, JSONB for raw import rows, row-level security later |
| Queue / cache | Redis 7 + Laravel Horizon | Job visibility and retries |
| Search | Meilisearch | Typo-tolerant customer/order search |
| Files | S3-compatible (MinIO self-hosted or S3) | Import files, agreement PDFs |
| Auth | Laravel Sanctum (SPA cookies) + TOTP 2FA | No token handling in the browser |
| Infra | Docker Compose; Nginx; nightly `pg_dump` to off-site storage | Simple to run on one VPS for Phase 1 |
| Observability | Sentry, Horizon dashboard, structured JSON logs | Find failed imports quickly |

Fast alternative for the admin UI: Laravel Filament 3 cuts about 3 weeks from Phase 1, at the cost of less control over the UI.

### API surface (REST, `/api/v1`)

| Resource | Endpoints |
| --- | --- |
| Orders | `GET /orders` (filters, sort, cursor pagination), `POST /orders`, `GET/PATCH /orders/{id}`, `POST /orders/{id}/transitions` |
| Payouts | `GET /orders/{id}/payout-events`, `POST /orders/{id}/payout-events`, `POST /payout-statements` (upload + match) |
| Customers | `GET/POST /customers`, `GET/PATCH /customers/{id}`, `POST /customers/{id}/merge` |
| Imports | `POST /imports`, `GET /imports/{id}/preview`, `POST /imports/{id}/commit`, `POST /imports/{id}/rollback` |
| Exceptions | `GET /exceptions`, `PATCH /exceptions/{id}` |
| Reference | `/agents`, `/agents/{id}/aliases`, `/lead-sources`, `/products` |
| Reports | `GET /reports/{key}?from&to&format=csv\|xlsx` |

State changes go through `POST /transitions` with `{to, occurred_at, reason}`, never through a PATCH of the status field, so every change is validated and logged.

### Security and audit

- RBAC with permissions enforced in Laravel policies; the UI hides what the API refuses.
- 2FA mandatory for Admin, Finance and Super Admin; session timeout 8 hours.
- Personal data (phone, email, address) masked for Data Entry and Agent roles; full value shown on click and logged.
- Encryption at rest (disk) and TLS everywhere; database backups encrypted, restore tested monthly.
- `audit_log` stores actor, before/after diff, IP and time for every write; append-only, never edited.
- Soft delete only; a purge job removes personal data after the retention period once it is confirmed.
- Rate limiting on auth and import endpoints.

### Engineering practices

- Semantic Versioning; the `VERSION` file and `CHANGELOG.md` are updated with every change merged to main.
- CI: PHPStan level 8, Pest tests, ESLint/TypeScript strict, Playwright smoke tests on the import wizard.
- Database migrations only through Laravel migrations; seeders for agents, sources and products.
- Environments: local (Docker), staging (copy of anonymized data), production.

## Future features and scope

Later phases build on the Phase 1 events and ledger, so none of them needs a schema rewrite. Each item lists the logic it adds.

| Feature | Phase | Logic it adds |
| --- | --- | --- |
| Commission rate cards | 2 | Rate per product × provider × period × agent tier; add-on bonuses; renewals at a separate rate. On install, the system writes an `expected` payout event; reconciliation compares paid vs expected. |
| Agent payout calculation | 2 | Agent share per order (fixed or % of provider commission), clawback recovery from future pay, monthly agent statement PDF. |
| Agent portal (web + PWA) | 2 | Agents see own orders, payout status, scorecard; submit new orders as drafts that admins approve. |
| Notifications | 2 | Email / WhatsApp / Slack: install date tomorrow, order not installed after N days, payout missing after 30 days, clawback received. Rules editable by admins. |
| Agreement PDF intake | 2 | Upload the Rogers agreement PDF; extract name, account, order number, products, credits; create a draft order for review. Replaces today's manual logging from PDFs. |
| Lead management | 2 | Leads from Facebook forms and call lists before they become orders; lead → order conversion; source ROI with ad spend. |
| Follow-up tasks | 2 | Task per order (call before install, check install, chase payout) with due dates and owner. |
| Churn and renewal tracking | 3 | Contract term end dates from promotions (e.g. 36-month term); renewal pipeline 60 days before expiry; flag clawback-risk windows. |
| OASYS / provider integration | 3 | If API or export access exists: nightly sync of order status and installs, auto-close exceptions. Fallback: scheduled CSV drop folder. |
| Fraud and risk scoring | 3 | Rules from history: repeated customer, mismatched contact data, past fraud alerts, cancel-after-install patterns per agent. |
| Multi-provider | 3 | Provider becomes a first-class dimension (Rogers, Telus, Bell); rate cards and account formats per provider. |
| Multi-tenant | 3 | If the CRM is sold to other dealer offices: tenant\_id on every table, row-level security, per-tenant branding. |
| Analytics warehouse | 3 | Nightly export to a reporting schema or BI tool; cohort views (install and clawback by sale month). |
| AI assist | 3 | Classify free-text notes, suggest duplicate merges, draft dispute emails from the payout ledger. |

## Roadmap, milestones, team and estimates

Phase 1 takes 10 weeks with 2 developers and part-time QA, about 25 person-weeks. Go-live is gated on the migration sign-off: Sep–Oct row counts and PAID counts match the CSVs.

```mermaid
gantt
    title Phase 1 goes live in 10 weeks, on Mar 12, 2027 (assumes Jan 4, 2027 start)
    dateFormat YYYY-MM-DD
    axisFormat %b %d
    section Phase 1
    Discovery and sign-offs         :2027-01-04, 2027-01-15
    Foundation - schema, auth, CI   :2027-01-11, 2027-01-29
    Import pipeline + migration     :2027-01-25, 2027-02-19
    Orders, customers, agents UI    :2027-02-01, 2027-02-26
    Payouts + reconciliation        :2027-02-15, 2027-03-05
    Dashboard and reports           :2027-02-22, 2027-03-05
    UAT and admin training          :2027-03-08, 2027-03-12
    Phase 1 go-live                 :milestone, crit, 2027-03-12, 0d
    section Later
    Phase 2 - portal, rates, alerts :2027-03-15, 2027-05-28
    Phase 3 kickoff                 :milestone, 2027-06-01, 0d
```

Workstreams overlap on purpose: the import pipeline starts in week 4 so migrated data is available to build the UI against real records.

### Phase 1 deliverables and acceptance criteria

| Workstream | Deliverable | Accepted when |
| --- | --- | --- |
| Discovery | Answers to the open questions; signed field dictionary | PAY2, RENEW, Ref and the folder rule are confirmed in writing |
| Foundation | Schema, migrations, auth, RBAC, audit log, CI | All roles tested; every write appears in the audit log |
| Import + migration | Wizard, normalizers, validators, Notes parser, rollback | Sep (330) and Oct (295) import with matching counts; exceptions triaged |
| Core UI | Orders, customers, agents, sources, products | Admin creates, edits and transitions an order end to end |
| Payouts | Ledger, aging board, statement reconciliation, disputes | A sample provider statement auto-matches ≥ 95% by account number |
| Dashboard + reports | KPI tiles, charts, agent scorecard, 5 standard reports | Report figures tie to the order list for the same filter |
| UAT + training | Test scripts, admin guide, one training session | Admins run a full month's import without developer help |

### Team and effort

| Role | Allocation | Phase 1 effort |
| --- | --- | --- |
| Backend developer (Laravel) | 100% | 10 weeks |
| Frontend developer (Next.js) | 100% from week 2 | 9 weeks |
| QA / product owner | 50% | 5 weeks |
| Business owner (decisions, UAT) | \~2 hours a week | — |

### Later phases

- **Phase 2 (about 11 weeks):** rate cards and expected commission, agent payout statements, agent portal, notifications, agreement PDF intake, lead management, follow-up tasks.
- **Phase 3 (scoped after Phase 2):** provider integration, churn and renewal pipeline, fraud scoring, multi-provider, multi-tenant, analytics warehouse, AI assist.

## Risks, open questions and decisions

The payout logic cannot be finalized until the business confirms what PAY2, RENEW and Ref mean. Everything else can start now.

### Open questions

- [ ] What does `PAY2` mean: second installment of commission, or a second payout attempt?
- [ ] What does `RENEW` mean for commission: a renewal rate, or no payout?
- [ ] Is `Ref` (Yes/No, Sep only) a referral flag or a verification check? Why does every Sales call row say Yes?
- [ ] Is the folder rule (folder decides agent credit, not the OASYS login) official policy?
- [ ] Does the provider send a commission statement file, and in what format?
- [ ] Which customer contact fields are required for a valid order (phone, email, both)?
- [ ] How long must customer personal data be kept after a cancellation?
- [ ] Who receives agent payouts and on what schedule?

### Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Payout meanings misread | Wrong commission totals in reports | Map legacy values to events behind a configurable table; confirm before go-live |
| Admins keep using spreadsheets | Two sources of truth | Import is the only path for bulk data; monthly report generated only from the CRM |
| Personal data exposure (phones, emails, addresses) | Privacy breach, provider contract risk | RBAC, field masking for Data Entry, encryption at rest, audit log, no data in Notes |
| Late-Sep rows missing contact data | Incomplete migration | Exception queue with owners; back-fill from agreements |
| Volume concentrated on one agent | Attribution disputes | Explicit attribution rule stored per order, visible on the order page |
| Provider changes formats | Import breaks | Column alias mapping and account-type rules are config, not code |