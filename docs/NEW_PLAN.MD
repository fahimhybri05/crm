# PrimeConnect — Rogers Authorized Dealer Platform
## Developer Specification (Enhanced)

| | |
|---|---|
| **Document version** | 2.0.0 (enhanced from source spec v1) |
| **Project** | Public website + internal admin/CRM system for a Rogers authorized dealer (PrimeConnect) |
| **Owner** | K M Shahriar Hossain — dealer, agent code `KM`, under Inspire Wireless |
| **Audience** | Developer / technical lead |
| **Status** | Draft for build. Resolve the questions in §17 before Phase 1 starts |

> **Golden rule:** Anything marked **(configurable)** must be editable by the Super Admin in the admin panel. Do not hard-code it, seed it as fixed data, or put it in `.env`.

---

## Table of Contents

1. [Business Context](#1-business-context)
2. [System Overview & Architecture](#2-system-overview--architecture)
3. [Roles, Permissions & Access Control](#3-roles-permissions--access-control)
4. [Public Website](#4-public-website)
5. [Order Management (Order Board)](#5-order-management-order-board)
6. [PDF Agreement Upload & Auto-Extraction](#6-pdf-agreement-upload--auto-extraction)
7. [Commission System](#7-commission-system)
8. [Commission Reconciliation (Phase 2)](#8-commission-reconciliation-phase-2)
9. [Leads](#9-leads)
10. [Dashboards & Reports](#10-dashboards--reports)
11. [Data Model](#11-data-model)
12. [API Surface](#12-api-surface)
13. [Technical & Non-Functional Requirements](#13-technical--non-functional-requirements)
14. [Data Migration (Notion Import)](#14-data-migration-notion-import)
15. [Build Phases & Milestones](#15-build-phases--milestones)
16. [Acceptance Test Plan](#16-acceptance-test-plan)
17. [Open Questions & Spec Gaps](#17-open-questions--spec-gaps)
18. [Glossary](#18-glossary)

---

## 1. Business Context

PrimeConnect is a **Rogers authorized dealer** that sells Rogers services:

- Home Internet
- TV
- Home Security
- 5G Home Internet
- Mobile
- Rogers Business Internet

Customers sign up through the dealer. **Rogers handles installation and billing directly.** The dealer earns commission from **Inspire Wireless** (the master dealer) for each installed product.

### 1.1 Organisational structure

```
Inspire Wireless (master dealer — pays commission, sends monthly Excel report)
        │
        ▼
K M Shahriar Hossain (Super Admin, agent code KM)
        ├── Agents      (sub-dealers / reps — sell under KM, earn per-product payouts)
        └── Employees   (staff — process orders, manage leads, follow up installs)
```

### 1.2 Current pain point → target state

| Today (manual) | Target (this system) |
|---|---|
| One Notion database per month | One `orders` table, filtered by month |
| Customer data typed manually from Rogers PDF agreements | PDF upload → automatic extraction → review → confirm |
| Commission worked out by hand | Rate cards per person + automatic calculation |
| Missing commissions found by eye in Inspire's Excel | Automated reconciliation + Missing Sales report |
| No access separation between agents | Strict role- and owner-scoped access |

---

## 2. System Overview & Architecture

### 2.1 Components

| # | Component | Access |
|---|---|---|
| 1 | **Public website**: homepage, service/pricing pages, lead form | Public |
| 2 | **Admin panel**: CRM, order board, commissions, leads, CMS | Authenticated, role-scoped |
| 3 | **Background workers**: PDF extraction/OCR, bulk import, notifications, reconciliation | Internal |
| 4 | **Private file storage**: agreement PDFs, import files | Signed URLs only |

### 2.2 Core modules

| Module | Super Admin | Agent | Employee | Phase |
|---|:-:|:-:|:-:|:-:|
| Website content editor (pages, pricing, banners, SEO) | ✅ | — | — | 1 |
| User management (agents, employees, permissions) | ✅ | — | — | 1 |
| Commission structure (rate cards, tiers, multipliers) | ✅ | — | — | 1 |
| Order board | ✅ all | 🔒 own | 🔒 all/assigned | 1 |
| PDF upload + auto-extraction | ✅ | 🔒 own | ✅ (on behalf of agent) | 1 |
| Leads inbox | ✅ | 🔒 assigned (optional, see §17) | ✅ | 1 |
| Reports | ✅ all | 🔒 own | 🔒 operational only | 1 |
| Audit log viewer | ✅ | — | — | 1 |
| Commission file import + Missing Sales | ✅ | — | — | 2 |
| Notifications (email/SMS) | ✅ config | receives | receives | 2 |

### 2.3 Suggested stack (developer's choice; must be documented)

| Layer | Option A (recommended) | Option B |
|---|---|---|
| Backend | Laravel 11+ (PHP 8.3) | Node.js (NestJS) |
| Frontend (admin) | Inertia + React, or a Next.js SPA | Next.js (App Router) |
| Public site | Server-rendered (Blade/Next SSR) for SEO | Next.js SSR/ISR |
| DB | PostgreSQL 16 | MySQL 8 |
| Queue | Redis + Laravel Horizon | Redis + BullMQ |
| Storage | S3-compatible (AWS S3, Wasabi, MinIO) | — |
| PDF text | `pdftotext` (Poppler) / `pdfplumber` | — |
| OCR | `ocrmypdf` + Tesseract 5 (self-hosted) | Cloud OCR (Google Document AI / AWS Textract) |
| Excel I/O | `maatwebsite/excel` / PhpSpreadsheet | `exceljs` |
| Data grid (board) | TanStack Table / AG Grid Community | — |

### 2.4 High-level flow

```
            ┌────────────────────┐
 Visitor ──▶│  Public Website    │──lead form──▶ Leads Inbox ──convert──┐
            └────────────────────┘                                     │
                                                                       ▼
 Agent/Employee ──upload PDF──▶ Extraction Queue ──▶ Review Screen ──▶ ORDER
                                 (text / OCR + parser)                   │
                                                                         │ status → Installed
                                                                         ▼
                                                              Commission Engine
                                                        (dealer line + agent line per product)
                                                                         │
 Inspire Excel ──upload──▶ Reconciliation ──▶ Pay Status + Missing Sales │
                                                                         ▼
                                                           Payout Reports / Dashboards
```

---

## 3. Roles, Permissions & Access Control

### 3.1 Super Admin (dealer, single account)

- Full access to everything.
- Edits all website content: homepage, service pages, pricing, banners, images, contact info, FAQ, SEO meta.
- Creates, edits and deactivates Agent and Employee accounts.
- Sets and edits the commission structure for each person (§7).
- Sees, edits and deletes all orders, leads and reports. Deletes are **soft deletes**, see §3.5.
- Approves payouts and marks them paid.
- Imports and exports data (CSV/Excel), including Notion history.
- Views the audit log.
- Owns the agent code `KM`. His own sales carry no agent payout (§7.1).

### 3.2 Agent (sub-dealer / rep)

- Own login and dashboard.
- Uploads PDF agreements. Resulting orders are **auto-assigned to the uploading agent**; the agent cannot reassign them.
- Sees and edits **only their own** orders. They never see other agents' orders, customers or earnings, and no aggregate (such as a team total) may reveal them.
- Sees own commission: per order, per month, paid vs pending, clawbacks.
- Cannot change commission rates, website content, users, or **pay status**.
- **Recommended restriction (confirm, §17):** agents can edit customer contact fields and notes, but cannot set status to `Installed` or `Cancelled`. Status drives money, so an agent marking their own orders `Installed` is a conflict of interest.

### 3.3 Employee (staff)

- Own login and dashboard.
- Order visibility is **(configurable per employee)**: `all orders` or `assigned orders only`.
- Updates statuses, install dates and notes; follows up installs and cancellations.
- Uploads PDFs **on behalf of an agent**. Selecting the agent is mandatory on the review screen.
- Manages the leads inbox.
- Cannot change commission rates or website pricing.
- **Commission visibility is (configurable per employee)**: `can_view_commission` boolean, default `false` (see §17).

### 3.4 Permission matrix

Legend: ✅ allowed · 🔒 own/assigned scope only · ⚙️ depends on per-user toggle · — denied

| Capability | Super Admin | Agent | Employee |
|---|:-:|:-:|:-:|
| View orders | ✅ | 🔒 own | ⚙️ all / assigned |
| Create order (manual or PDF) | ✅ | 🔒 self as agent | ✅ (must pick agent) |
| Edit customer fields / notes | ✅ | 🔒 | ⚙️ |
| Change order status | ✅ | — *(recommended)* | ⚙️ |
| Change install date | ✅ | 🔒 *(confirm)* | ⚙️ |
| Change order's agent | ✅ | — | — *(confirm)* |
| Edit pay status | ✅ | — | — |
| Delete order (soft) | ✅ | — | — |
| Bulk status change | ✅ | — | ⚙️ |
| Export CSV/Excel | ✅ all | 🔒 own | ⚙️ scoped |
| Download agreement PDF | ✅ | 🔒 own | ⚙️ scoped |
| View commission amounts | ✅ all | 🔒 own agent payout only | ⚙️ `can_view_commission` |
| View dealer commission / dealer keeps | ✅ | — | — |
| Edit rate cards / tiers / multipliers | ✅ | — | — |
| Mark payout paid | ✅ | — | — |
| Leads inbox | ✅ | — *(confirm)* | ✅ |
| CMS / pricing | ✅ | — | — |
| User management | ✅ | — | — |
| Audit log | ✅ | — | — |
| Reconciliation import | ✅ | — | — |

> An agent may see **their own payout** per order. Agents must **never** see the dealer commission or dealer-keeps figure; that would expose the dealer's margin.

### 3.5 Permission rules (required from day one)

1. **RBAC + ownership on every route, page, API endpoint, export, and file download.** Authorise at the policy/query layer (global query scopes), not only in the UI.
2. **IDOR protection:** changing `/orders/123` to `/orders/124` must return `404` (preferred, so existence is not leaked) or `403`. The same applies to file downloads, exports, search endpoints, autocomplete endpoints and report endpoints.
3. **No aggregate leaks:** dashboards and counts for an agent are computed from that agent's scope only.
4. **Audit log** (append-only) records:
   - order create/update/delete, with field-level before/after diff
   - status changes, install date changes, agent reassignment, pay status changes
   - rate card, tier, multiplier and threshold changes
   - payout marked paid or unpaid
   - user create/deactivate/role change/permission toggle
   - login success/failure, password reset, 2FA changes
   - file downloads of agreement PDFs (who accessed which customer document)
   - Each entry stores: `actor_id`, `action`, `entity_type`, `entity_id`, `before`, `after`, `ip`, `user_agent`, `created_at`.
5. **Deactivation ≠ deletion.** A deactivated user cannot log in, and all their orders, commission lines, payouts and audit records stay intact and visible in reports under their name, marked "(inactive)".
6. **Soft deletes everywhere** for business entities (`deleted_at`). Hard delete only via a Super Admin "purge" action that is itself audited, for privacy requests.

---

## 4. Public Website

> Homepage visual design is not the current priority. The **content structure must be fully CMS-driven** so design can change later without code changes.

### 4.1 Pages

| Page | Content (all editable) |
|---|---|
| **Homepage** | Hero (headline, sub-headline, CTA, background image), services overview cards, current offers/pricing highlights, "Why buy through an authorized dealer", testimonials (optional), lead form |
| **Internet** | Speed tiers with monthly pricing, features, promo badge, CTA |
| **TV** | Packages with pricing and channel highlights |
| **Bundles** | Internet + TV combos |
| **Business Internet** | Business tiers, contact CTA |
| **5G Home Internet** | Plans and availability note |
| **Mobile** | Plan highlights |
| **About / Contact / FAQ** | Rich text, FAQ as Q&A repeater |
| **Privacy Policy / Terms** | Rich text |

### 4.2 Pricing as single source of truth

- A `pricing_plans` table (service category, name, speed/label, monthly price, promo price, promo end date, features list, badge, sort order, active flag). **(configurable)**
- All pages render prices from this table, so one change updates the homepage highlights, service pages and bundles at once.
- An optional `valid_until` hides expired promos automatically.
- Public pricing is **separate from** the internal `products` used on orders and commission. Link them optionally, but they serve different purposes.

### 4.3 Lead capture form

| Field | Rules |
|---|---|
| Name | required |
| Phone | required, normalised to E.164 (`+1XXXXXXXXXX`) |
| Email | optional or required **(configurable)**, validated |
| Service address or postal code | required. Validate Canadian postal code `A1A 1A1` |
| Service interested in | select, options from services list **(configurable)** |
| Message | optional |
| Consent checkbox | required. CASL-compliant consent-to-contact text **(configurable)** |

- On submit, the lead is created with `source_page` (URL), `utm_*` params, `referrer` and timestamp.
- Email notification goes to the Super Admin (Phase 1), plus optional recipients **(configurable)**.
- Spam protection: honeypot field, rate limiting per IP, and Cloudflare Turnstile or reCAPTCHA v3.
- The success message is **(configurable)**.

### 4.4 Global settings (configurable)

- "Rogers Authorized Dealer" branding (required display).
- Business legal name, address, phone, email, hours, social links.
- Logo, favicon, brand colours.
- Footer text and legal disclaimer.

### 4.5 SEO & performance

- Per-page editable `title`, `meta description`, OG image and canonical URL.
- Auto-generated `sitemap.xml` and `robots.txt`.
- `LocalBusiness` JSON-LD schema from the settings.
- Mobile-first responsive layout, Lighthouse ≥ 90 for performance and SEO on the homepage, lazy-loaded optimised images (WebP/AVIF).

---

## 5. Order Management (Order Board)

The heart of the system. It replaces the per-month Notion databases with **one `orders` table, filtered by month**.

### 5.1 Order fields

| Field | Type | Required | Notes |
|---|---|:-:|---|
| `customer_last_name` | string | ✅ | Stored separately |
| `customer_first_name` | string | ✅* | *May be blank for business orders |
| `display_name` | computed | — | `Lastname, Firstname`. For business orders, the company name |
| `business_name` | string | — | For business orders |
| `order_type` | enum | ✅ | `residential` / `business` / `mobile` / `5g` (drives the date rules in §5.4) |
| `account_number` | string | ✅* | Rogers account, e.g. `099-xxxx-xxxx`. Business orders use the order number. Store normalised (digits only) plus display format |
| `order_number` | string | — | Business orders `K36xxxxx` |
| `phone` | string | — | E.164 normalised |
| `email` | string | — | Lower-cased |
| `address_line`, `city`, `province`, `postal_code` | string | — | Structured. Province as 2-letter code. Postal code normalised `A1A 1A1` |
| `products` | relation | ✅ | Multi-select via `order_products` (§5.2) |
| `monthly_price` | decimal(10,2) | — | From agreement, editable |
| `agent_id` | FK users | ✅ | Auto-set for agent uploads |
| `source_id` | FK sources | ✅ | **(configurable list)** seeded: FACEBOOK, SALES CALL, REFERRAL, WEBSITE, OTHER |
| `sale_date` | date | ✅ | |
| `install_date` | date | — | Defaults per §5.4 |
| `installed_at` | date | — | Actual date status became `Installed`. Drives the payout month (see §17-G2) |
| `status_id` | FK order_statuses | ✅ | **(configurable list)** seeded: Scheduled, Installed, Cancelled |
| `pay_status` | enum | — | `PAID` / `MISSING` / `CANCELLED` / `CLAWBACK` / null (§8) |
| `notes` | text | — | Free text |
| `lead_id` | FK leads | — | If converted from a lead |
| `assigned_employee_id` | FK users | — | For "assigned only" employee scope |
| `agreement_file_id` | FK files | — | Original PDF |
| `extraction_id` | FK extraction_runs | — | Raw text + parser output |
| `created_by`, `updated_by` | FK users | ✅ | |
| `created_at`, `updated_at`, `deleted_at` | timestamps | | |

### 5.2 Products (configurable, seeded)

| Category | Seeded products |
|---|---|
| Internet | 100 Mbps, 500 Mbps, 1 GiG, 2 GiG |
| TV | App TV, Essential TV, PLUS (Popular), Ultimate TV |
| Home Security | Home Security |
| 5G | 5G Home Internet |
| Business | Business Internet 1.5 Gig |
| Mobile | Mobile *(plan name in `order_products.detail`, no fixed product value)* |
| Add-ons | XLE (extra box), Home Phone, *other extras as added* |

Each product has:

- `code`, `name`, `category`, `active`, `sort_order`
- `commission_mode`: `own_rate` / `same_as_product` / `flat` (§7.2)
- `commission_ref_product_id` (when `same_as_product`)
- `extraction_aliases`: strings or regexes the parser maps to this product, e.g. `"Ignite 1Gbps"` → 1 GiG **(configurable)**

**Bundles** are stored as **multiple `order_products` rows on one order**, e.g. `500 Mbps` + `PLUS`, because commission is paid **per product**. Each `order_products` row can carry its own quantity (for example 2× XLE) and an optional `detail` text.

### 5.3 Status semantics

Statuses are configurable, so the commission engine must **not** depend on status names. Each status carries semantic flags:

| Field | Meaning |
|---|---|
| `is_installed` | Earns commission |
| `is_cancelled` | Terminal, no commission. Triggers a clawback if it was previously installed and paid |
| `is_open` | Pending (e.g. Scheduled). Shows in follow-up lists |
| `color` | Board badge colour |

Allowed transitions (default; enforce in the service layer):

```
Scheduled ──▶ Installed ──▶ Cancelled (post-install = disconnect → clawback logic)
    │                ▲
    └──▶ Cancelled   └── (Installed ◀── Scheduled re-open allowed by Super Admin only)
```

### 5.4 Board behaviour (match the Notion experience)

- **Table view**: sortable and resizable columns, column show/hide, saved per user.
- **Filters**: month (by sale month **or** install month, toggle), agent, source, status, product, pay status, order type, install date range. Filter state is kept in the URL so views can be shared and bookmarked.
- **Search**: name, phone (any format), email, account number, order number.
- **Inline editing**: click a cell to edit status, install date or notes. Saves optimistically, rolls back on error, and is audited.
- **Saved views**: e.g. "This month — Scheduled", "Missing pay status".
- **Counts header**: total, installed, scheduled, cancelled for the current filter.
- **Bulk actions**: multi-select → change status, change install date, assign employee, export. Bulk status change shows a confirmation summary, e.g. "12 orders → Installed; 2 skipped (no permission)".
- **Export**: the filtered view to CSV/XLSX, permission-scoped, with column selection.
- **Order detail drawer**: all fields, products, PDF preview/download, extraction raw text (Super Admin), commission lines (permission-gated), and an audit timeline.
- **Pagination**: server-side, so it stays fast at 10k+ rows.

#### Daily install board (checked every morning)

- Tabs: **Today / Tomorrow / Week ahead** (and a date picker).
- Grouped by product (and optionally by agent), with a count per group.
- Shows orders whose `install_date` falls in the range and whose status `is_open`.
- A "Past due" section lists orders with `install_date < today` that are still `Scheduled`.
- Printable / PDF export.

#### Duplicate detection

- Before saving (manual, PDF, or import), check for an existing **non-deleted** order with the same **normalised `account_number`** or **`order_number`**.
- If found, show a warning modal with a link to the existing order. The user can **cancel** or **override with a reason**; the override reason is audited.
- **Never dedupe by name alone.** The same customer can legitimately have two orders.
- DB: non-unique indexes on `account_number_normalized` and `order_number`. Uniqueness is enforced in the application so the override is possible.

### 5.5 Date rules (defaults, editable per order)

| Order type | `sale_date` default | `install_date` default |
|---|---|---|
| Residential | Upload date (or folder date in bulk/import) | `sale_date + 3 days` |
| Business | Upload date | `sale_date + 7 days` |
| Mobile / 5G device | Upload date | `sale_date` (same day) |

- Offsets are **(configurable)** per order type.
- When extraction finds an agreement date, it takes precedence over the upload date for `sale_date`.
- Business timezone is **(configurable)**. All "today/tomorrow" logic uses the business timezone, not the server's UTC (see §17).

---

## 6. PDF Agreement Upload & Auto-Extraction

### 6.1 End-to-end flow

```
[Upload: single or bulk]
        │  validate: PDF MIME + magic bytes, size ≤ 20 MB (configurable), not encrypted
        ▼
[Store original in private bucket] → file record (sha256 hash)
        │  sha256 already exists? → flag "Same file already uploaded" (fast dedupe)
        ▼
[Queue job: ExtractAgreement]
        │
        ├─ Has text layer? (pdftotext output ≥ N meaningful chars)
        │      yes → digital path
        │      no  → OCR path (ocrmypdf --deskew --rotate-pages → Tesseract eng)
        ▼
[Classify template] residential / business OASYS / 5G / mobile / unknown
        ▼
[Template parser] → fields + per-field confidence
        ▼
[Normalise] names, phone (E.164), postal code, account number, money, dates
        ▼
[Product mapping] text → products via extraction_aliases
        ▼
[Dedupe check] account_number / order_number
        ▼
[Review queue item] status: extracted | needs_review | duplicate | failed
        ▼
[Review screen] user verifies/edits, selects Agent (if not agent) + Source → Confirm
        ▼
[Order created] PDF attached, raw text stored, audit entry, commission evaluated (§7)
```

### 6.2 Extracted fields

| Field | Digital residential | Scanned business (OCR) | 5G / Mobile |
|---|:-:|:-:|:-:|
| Customer name | ✅ | ✅ (company / contact) | ✅ |
| Account number | ✅ | → order number `K36xxxxx` | ✅ |
| Order number | — | ✅ | ? |
| Email | ✅ | ⚠️ often | ✅ |
| Phone | ✅ | ⚠️ | ✅ |
| Service address | ✅ | ⚠️ sometimes absent | ✅ |
| Products / services | ✅ | ✅ | ✅ |
| Monthly price | ✅ | ⚠️ | ✅ |
| Agreement / sale date | ✅ | ✅ | ✅ |

### 6.3 Extraction rules

1. **Build parsers against real samples** provided by the dealer: residential digital, business scanned, 5G, mobile. Each template gets its own parser class behind a common interface:
   ```
   interface AgreementParser {
     supports(text): bool          // template detection by anchor phrases
     parse(text): ExtractionResult // fields + confidence + warnings
   }
   ```
2. **Never guess.** If a field can't be found with confidence, return `null`. The review screen shows it blank and highlighted for manual entry.
3. **Per-field confidence.** Low-confidence fields (e.g. OCR scores below a threshold, or a regex match outside its expected anchor region) are highlighted amber on the review screen.
4. **Store the raw text** (and OCR confidence) in `extraction_runs`, linked to the order, for debugging. Super Admin can see it in the order drawer.
5. **Filename hint:** if no phone is found in the PDF, parse a 10-digit number from the filename and offer it as a *suggestion*. It is pre-filled but marked "from filename", never silently accepted.
6. **Parser regression suite:** every sample PDF plus its expected JSON output lives in `tests/fixtures/agreements/`. CI fails if accuracy regresses.
7. **Re-run extraction:** Super Admin can re-run the parser on a stored PDF after the parser improves. The result goes to a diff view and does not overwrite the order automatically.
8. **Unknown template:** fall back to a generic extractor (email/phone/postal regexes) with status `needs_review`.

### 6.4 Bulk upload & review queue

- Drag-and-drop multiple PDFs (limit **(configurable)**, e.g. 50 per batch).
- Each file becomes a queue item with a live status (polling or WebSocket):

| Status | Meaning | User action |
|---|---|---|
| `processing` | Extraction running | wait |
| `extracted` | All key fields found | quick-confirm |
| `needs_review` | Some fields blank or low-confidence | review and fill |
| `duplicate` | Matching account/order exists | skip (default) or override with reason |
| `failed` | Corrupt, encrypted, or OCR failure | retry / manual entry |

- Batch-level defaults: set Agent, Source and Sale date once for the whole batch, overridable per item.
- Keyboard-driven review (Next / Confirm / Skip) for speed.
- Unconfirmed queue items persist across sessions and are purged after **(configurable)** 30 days.

### 6.5 Review screen

- Split view: **PDF preview** on the left, **pre-filled form** on the right. Clicking a field highlights where it was found, where feasible.
- Required before confirm: name, account/order number, at least one product, agent, source, sale date.
- Shows the computed default install date (§5.5) and the duplicate warning, if any.

---

## 7. Commission System

### 7.1 Business rules

1. Commission is earned **only on orders whose status `is_installed`**.
2. **Payout month = install month.** An order sold in October and installed in November pays in November.
3. Commission is calculated **per product line** (internet + TV = two lines; 2× XLE = quantity 2).
4. **Two layers, three figures**, all shown to Super Admin:

| Figure | Formula | Visible to |
|---|---|---|
| **Dealer commission** | Σ dealer tier rate per product (tier of that install month) | Super Admin |
| **Agent payout** | Σ agent rate per product (agent's rate card, effective at install date, by source) × multiplier | Super Admin, the agent (own), employee (⚙️) |
| **Dealer keeps** | Dealer commission − Agent payout | Super Admin |

5. Orders where agent = `KM` (Super Admin): **agent payout = 0**, dealer commission still counts.
6. **No rates are hard-coded or pre-loaded.** All rate fields start blank (treated as `0`, flagged as "rate not set"). The Super Admin enters everything manually.

### 7.2 Rate cards (configurable)

#### Agent rate cards

- One rate card per Agent (and per Super Admin, for structural consistency even if unused).
- **Rate per product**, optionally **per source**:

| Agent | Product | Source | Rate | Effective from |
|---|---|---|---|---|
| Agent A | 1 GiG | *(default — any source)* | $__ | 2026-09-01 |
| Agent A | 1 GiG | FACEBOOK | $__ | 2026-09-01 |
| Agent A | PLUS | *(default)* | $__ | 2026-09-01 |

- **Resolution order:** source-specific rate → default (any source) rate → `0` with a "rate not set" warning.

#### Dealer tier rate cards

- Tier 1 / Tier 2 / Tier 3: one rate per product per tier, with an effective date.

#### Effective dating (critical)

- Rates are **append-only versions** with `effective_from`. Editing a rate means creating a new version from a date.
- **Historical orders keep the rate in force at their install date.** History is never recalculated silently.
- Recalculation of a past period is an **explicit Super Admin action** ("Recalculate month X"). It shows a before/after diff, requires confirmation, and is audited. It is blocked for months whose payout is marked paid.

#### Product commission modes

| Mode | Behaviour | Example |
|---|---|---|
| `own_rate` | Uses the product's own rate from the card | 1 GiG |
| `same_as_product` | Uses the rate of the referenced product (same card, same tier, same source) | Business Internet 1.5 Gig pays at the 1 GiG rate |
| `flat` | Uses a single flat amount defined on the product (or on the card, see §17) | 5G, XLE add-on |

- Validate `same_as_product` references to prevent cycles (A→B→A) and chains deeper than one level.

### 7.3 Dealer tier logic

- The tier is determined by the **total installed count across the whole team** (all agents including KM) **in the install month**:

| Tier | Installs in month (default) |
|---|---|
| Tier 1 | 0–199 |
| Tier 2 | 200–249 |
| Tier 3 | 250+ |

- Thresholds are **(configurable)** and effective-dated.
- **Count unit (confirm, §17):** installed *orders* or installed *product lines*? The default assumption is orders.
- The tier affects **dealer commission only**, never agent payouts.
- **Provisional vs final:** during the month, dealer commission is shown as **provisional** using the current tier. Crossing a threshold re-prices **all dealer lines for that month** at the new tier (assuming Inspire pays the tier retroactively for the whole month; confirm). The tier freezes when the Super Admin **closes the month**.

### 7.4 Multipliers / bonuses

- A per-agent, per-month multiplier, with optional source scope, e.g. "Agent B, November 2026, FACEBOOK, ×2".
- A manual toggle by the Super Admin, with an optional trigger note: "Team hit 250 installs".
- Phase 2 option: an auto-suggest banner when the team crosses a configured threshold. Applying the multiplier still needs a manual confirm.
- The multiplier applies to agent payout lines only, and is stored on the line for traceability.

### 7.5 Commission engine

Commission lines are **materialised** in a `commission_lines` table, not computed on the fly. This makes history immutable, reports fast and reconciliation simple.

```text
on OrderStatusChanged(order, from, to):
    if to.is_installed and not from.is_installed:
        order.installed_at = order.install_date ?? today   # see §17-G2
        month = month_of(order.installed_at)
        for line in order.products:
            dealer_rate = resolve_dealer_rate(line.product, tier_for(month), order.installed_at)
            create commission_line(type=DEALER, amount=dealer_rate * qty, month, provisional=true)

            if order.agent != KM:
                rate = resolve_agent_rate(order.agent, line.product, order.source, order.installed_at)
                mult = multiplier(order.agent, month, order.source) ?? 1
                create commission_line(type=AGENT, amount=rate * qty * mult,
                                       rate_snapshot=rate, multiplier=mult, month)
        reprice_dealer_lines_if_tier_changed(month)

    if from.is_installed and to.is_cancelled:
        if month_of(order.installed_at) is OPEN and payout not paid:
            void existing lines (soft, audited)          # never got paid → just remove
        else:
            create CLAWBACK lines (negative, month = current month,
                                  linked to original line ids)

resolve_rate(card, product, source, date):
    p = product.mode == same_as_product ? product.ref : product
    if product.mode == flat: return product.flat_amount
    return card.version_at(date).rate(p, source) ?? card.version_at(date).rate(p, ANY) ?? 0 (+warning)
```

**Edge cases the engine must handle:**

| Case | Behaviour |
|---|---|
| Products added/removed on an already-installed order | Generate delta lines (add / void) and audit them |
| Install date changed to a different month after install | Move the lines if the old month is open; otherwise void and re-issue in the new month with an audit note |
| Agent reassigned after install | Void the old agent's lines and create new ones (if the month is open); otherwise a clawback from the old agent plus a new line for the new agent |
| Rate not set (0) | Line created at $0 with a `rate_missing` flag; dashboard shows a warning count |
| Order re-installed after cancel | New lines in the new install month |
| Month closed | Lines immutable; changes produce adjustment lines in the current open month |

### 7.6 Month close & payout tracking

- **Month lifecycle:** `OPEN → CLOSED → PAID (per agent)`.
  - **Close month** (Super Admin): freezes the tier and dealer lines and locks edits to that month's commission lines.
  - **Mark agent payout paid**: records amount, date, method and reference, and stores a snapshot. The agent sees "Paid on …" in their dashboard.
  - Re-open is Super Admin only, audited, and blocked if any payout in the month is paid (unpaid first).
- **Monthly agent commission report:** installed orders, per-product breakdown, multipliers, clawbacks, total owed, paid/pending, variance (owed − paid).
- **Clawbacks:** negative lines in the month they occur, linked to the original order and line. They reduce that month's agent payout and dealer commission.
- **Dealer monthly summary:** total dealer commission, total agent payouts, total kept, install count, current tier (provisional/final), clawbacks, and the "rate missing" count.

---

## 8. Commission Reconciliation (Phase 2)

Inspire Wireless sends a monthly commission report in Excel.

### 8.1 Flow

1. Super Admin uploads the Excel file and selects the **commission month**.
2. **Column mapping** screen. The header layout may change, so the mapping is remembered per sender: account number, customer name, product, amount, memo, phone, and so on.
3. **Matching**, in this order:
   1. Exact normalised **account number / order number**.
   2. Fallback **phone** (business lines often appear under short names).
   3. Unmatched rows are listed for **manual match** (search and link).
4. **Set pay status** on matched orders:

| Condition | Pay status |
|---|---|
| Line amount > $0 | `PAID` |
| $0 with a cancel/disconnect memo | `CANCELLED` or `CLAWBACK` (by memo keyword, keywords configurable) |
| Negative amount | `CLAWBACK` |
| Installed in that month but absent from the file | `MISSING` |

5. **Missing Sales report:** installed orders absent from the file, with name, account/order number, products, install date and agent. Exportable to XLSX in the format sent to Inspire. **$0 lines are listed separately**; they are not "missing".
6. **Highlight view:** the uploaded file's rows rendered with **green** = matched to an order in the system, **amber** = matched by fallback, **red** = not in the system.
7. **Amount variance (enhancement):** compare the paid amount with the expected dealer commission per order and flag mismatches beyond a tolerance **(configurable)**.
8. Every import is stored (`reconciliation_imports`) with the file, mapping and results, and can be re-run. Re-running is idempotent.

---

## 9. Leads

### 9.1 Lead fields

Name, phone, email, address/postal code, service interest, message, source page, UTM params, created date, **status**, assigned user, notes (threaded, timestamped), `converted_order_id`.

### 9.2 Statuses (configurable)

> ⚠️ **Source inconsistency:** the original list is *New / Contacted / Converted / Not qualified / Not interested*, but the stage mapping mentions *Follow Up*. The seed below includes both; confirm in §17.

| Status | Meaning (ad-tracking mirror) |
|---|---|
| New | Just arrived |
| Contacted | First contact made |
| Follow Up | Customer thinking it over |
| Converted | Sold, linked to an order |
| Not qualified | No service at address |
| Not interested | Price-shopping only |

### 9.3 Features

- Inbox with filters (status, assignee, service, date) and counters for "New" and "Overdue follow-up".
- Assign to an agent or employee, with an email notification to the assignee (Phase 2).
- **Follow-up date** field plus a "due today" list (enhancement).
- **Convert to order:** opens the order form pre-filled with the customer fields, sets the lead to `Converted` and links both ways. Source defaults to `WEBSITE` (or the lead's UTM-derived source).
- Duplicate lead detection: same phone or email within N days is merged or flagged.
- Phase 3: Meta Lead Ads webhook ingestion into the same inbox.

---

## 10. Dashboards & Reports

### 10.1 Dashboards

| Role | Widgets |
|---|---|
| **Super Admin** | This month: sales / installs / cancellations; installs today and tomorrow; current tier, with a progress bar to the next tier; commission summary (dealer / agent payouts / kept, provisional); top agents (installs, payout); leads waiting (New, overdue); "rate missing" warnings; past-due Scheduled orders |
| **Agent** | Own sales and installs this month; own earnings (pending / paid); payout history; upcoming installs; own cancellations / clawbacks |
| **Employee** | Today's and tomorrow's installs; orders needing follow-up (install date passed, still Scheduled); new and assigned leads; commission widgets only if `can_view_commission` |

### 10.2 Reports (all exportable to CSV/XLSX, all permission-scoped)

| Report | Dimensions |
|---|---|
| Monthly summary | by agent / source / product / order type; sales vs installs vs cancels; conversion rate |
| Install board | by day, grouped by product / agent |
| Commission report | per agent per month: lines, multipliers, clawbacks, totals |
| Dealer P&L | dealer commission vs agent payouts vs kept, per month, with tier |
| Payout ledger | owed vs paid vs outstanding per agent over time |
| Cancellation / clawback | rate by agent, source, product |
| Lead funnel | leads → contacted → converted, by source and service |
| Reconciliation (P2) | PAID / MISSING / CLAWBACK counts, Missing Sales list |
| Ad performance (P2) | ad spend (manual entry or import) vs sales, installs, cost-per-sale, cost-per-install by source |

**Acceptance:** report totals must equal the sum of the underlying `commission_lines`. Never compute totals by a different code path.

---

## 11. Data Model

Core tables. Money columns are `DECIMAL(10,2)` (or integer cents). No floats.

```text
users                (id, name, email, password, role[super_admin|agent|employee], agent_code,
                      is_active, two_factor_secret, last_login_at, timestamps, deleted_at)
employee_settings    (user_id, order_scope[all|assigned], can_view_commission, can_change_status,
                      can_bulk_edit, can_export)

products             (id, code, name, category, commission_mode[own_rate|same_as_product|flat],
                      commission_ref_product_id, flat_amount, extraction_aliases JSON,
                      is_active, sort_order)
sources              (id, name, is_active, sort_order)
order_statuses       (id, name, is_installed, is_cancelled, is_open, color, sort_order)

orders               (… see §5.1 …)
order_products       (id, order_id, product_id, quantity, detail, monthly_price)

files                (id, disk, path, original_name, mime, size, sha256, uploaded_by, timestamps)
extraction_runs      (id, file_id, method[text|ocr], template, raw_text, fields JSON,
                      confidence JSON, warnings JSON, parser_version, status, error, timestamps)
upload_batches       (id, uploaded_by, default_agent_id, default_source_id, timestamps)
upload_queue_items   (id, batch_id, file_id, extraction_run_id, status, order_id, override_reason)

rate_card_versions   (id, owner_type[agent|dealer_tier], owner_id|tier_no, effective_from,
                      created_by, note)
rate_card_entries    (id, version_id, product_id, source_id NULL, amount)
tier_threshold_versions (id, effective_from, tier1_max, tier2_max)   -- tier3 = > tier2_max
agent_multipliers    (id, agent_id, month, source_id NULL, factor, note, created_by)

commission_periods   (month PK, status[open|closed], final_tier, closed_at, closed_by)
commission_lines     (id, order_id, order_product_id, type[dealer|agent], kind[earn|clawback|
                      adjustment|void], agent_id, month, rate_snapshot, quantity, multiplier,
                      amount, tier, rate_version_id, provisional, rate_missing,
                      reverses_line_id, created_at)
payouts              (id, agent_id, month, amount_owed_snapshot, amount_paid, paid_at,
                      method, reference, marked_by)

leads                (id, name, phone, email, address, postal_code, service_interest, message,
                      source_page, utm JSON, status_id, assigned_to, follow_up_at,
                      converted_order_id, timestamps, deleted_at)
lead_statuses        (id, name, is_converted, is_closed, sort_order)
lead_notes           (id, lead_id, user_id, body, created_at)
order_notes          (optional threaded notes; `orders.notes` remains the legacy free-text field)

reconciliation_imports (id, month, file_id, column_mapping JSON, uploaded_by, stats JSON)
reconciliation_rows    (id, import_id, raw JSON, account_number, phone, amount, memo,
                        match_type[account|phone|manual|none], order_id, result_status)

cms_pages            (id, slug, title, meta_title, meta_description, og_image, blocks JSON,
                      is_published)
pricing_plans        (id, category, name, label, monthly_price, promo_price, promo_until,
                      features JSON, badge, sort_order, is_active)
settings             (key, value JSON)            -- business name, address, timezone, offsets…
audit_logs           (id, actor_id, action, entity_type, entity_id, before JSON, after JSON,
                      ip, user_agent, created_at)  -- append-only
```

**Key indexes:** `orders(agent_id, install_date)`, `orders(account_number_normalized)`, `orders(order_number)`, `orders(phone)`, `orders(status_id, install_date)`, `commission_lines(month, agent_id, type)`, `audit_logs(entity_type, entity_id)`, plus a full-text/trigram index on customer names.

---

## 12. API Surface

REST (or equivalent). Every endpoint is authenticated, policy-checked and scope-filtered.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/auth/login`, `/auth/logout`, `/auth/password/forgot`, `/auth/password/reset`, `/auth/2fa/*` | Auth |
| GET/POST | `/orders` | List (filters, search, pagination) / create |
| GET/PATCH/DELETE | `/orders/{id}` | Detail / inline edit / soft delete |
| POST | `/orders/bulk` | Bulk status/date/assign |
| GET | `/orders/export` | Scoped CSV/XLSX |
| GET | `/orders/install-board?range=today\|tomorrow\|week` | Daily board |
| POST | `/orders/check-duplicate` | Dedupe lookup |
| POST | `/uploads/batches` | Create batch + upload PDFs |
| GET | `/uploads/batches/{id}` | Queue status |
| POST | `/uploads/items/{id}/confirm` | Confirm → order |
| POST | `/uploads/items/{id}/retry` | Re-run extraction |
| GET | `/files/{id}/download` | Returns a short-lived signed URL after a permission check |
| CRUD | `/products`, `/sources`, `/order-statuses`, `/lead-statuses` | Config lists |
| CRUD | `/users`, `/users/{id}/settings` | User management |
| GET/POST | `/rate-cards/{owner}/versions` | Rate card versions |
| CRUD | `/tiers/thresholds`, `/multipliers` | Commission config |
| GET | `/commissions?month=&agent=` | Lines + totals |
| POST | `/commissions/periods/{month}/close` \| `/reopen` \| `/recalculate` | Period control |
| POST | `/payouts` | Mark paid |
| CRUD | `/leads`, POST `/leads/{id}/convert` | Leads |
| POST | `/public/leads` | Public form (rate-limited, captcha) |
| CRUD | `/cms/pages`, `/pricing-plans`, `/settings` | CMS |
| POST | `/imports/notion` | Migration |
| POST | `/reconciliation/imports`, GET `/reconciliation/imports/{id}/missing` | Phase 2 |
| GET | `/audit-logs` | Super Admin |
| GET | `/reports/{type}` | Reports |

---

## 13. Technical & Non-Functional Requirements

### 13.1 Security

- HTTPS everywhere (HSTS) with secure, HttpOnly, SameSite cookies and CSRF protection.
- Passwords: bcrypt/argon2, minimum 10 characters, breached-password check optional.
- **2FA (TOTP)**: mandatory for the Super Admin (the source says optional; recommended mandatory given the PII and financial data), optional for others.
- Login rate limiting and lockout, and the password reset token expires after 60 minutes.
- Session idle timeout **(configurable)**.
- Agreement PDFs live in a **private bucket**. Downloads go through a permission-checked endpoint that issues a ≤ 5-minute signed URL. No public URLs anywhere.
- Customer PII (name, phone, email, address) never appears in public pages, logs, error trackers (scrub it in Sentry) or URLs.
- Upload hardening: MIME and magic-byte check, size limit, reject encrypted or JS-embedded PDFs, and process them in an isolated worker.
- Encryption at rest for the DB volume and bucket (provider-level).
- **Privacy compliance:** customer data is Canadian personal information, so follow PIPEDA principles: a privacy policy, purpose limitation, access logging (audit of downloads), and a retention policy **(configurable)**. Lead form consent text should be CASL-compliant.
- Dependency scanning (Dependabot / `composer audit` / `npm audit`).

### 13.2 Performance

- Order board: first page < 500 ms at 20k orders. Search < 300 ms.
- PDF extraction: digital < 5 s, OCR < 60 s per file. The queue processes a 50-file batch without UI blocking.
- Public pages: TTFB < 400 ms, Lighthouse performance ≥ 90.

### 13.3 Reliability & operations

- **Backups:** automated daily DB dump plus file bucket sync, retained 30 daily / 12 monthly, stored off-site (a different provider or region). **A restore must be tested** before go-live and quarterly afterwards, with the result documented.
- Queue workers supervised (Supervisor/systemd/Horizon), with failed jobs visible to the Super Admin and retryable.
- Error tracking (Sentry or similar) with PII scrubbing and uptime monitoring.
- Separate **staging** and **production** environments. Migrations are versioned and reversible.
- Structured logging plus log rotation.

### 13.4 Maintainability & handover

- Source in a Git repository **owned by the dealer**, with the developer as collaborator.
- **Semantic Versioning** for releases (`MAJOR.MINOR.PATCH`) with a `VERSION` file and a `CHANGELOG.md` updated on every release.
- README: local setup, env variables, deploy steps, queue/OCR dependencies, backup/restore procedure.
- Automated tests: permission/IDOR tests, a commission engine unit-test matrix, a parser fixture suite, and import tests.
- **Handover package:** admin credentials, source access, deployment notes, architecture doc, runbook (backup restore, re-run extraction, close month).

### 13.5 Hosting

- On the **dealer's account**: domain, hosting, DNS, bucket, email sending (SES/Postmark/Mailgun), all with master credentials held by the dealer. The developer gets delegated access.
- Minimum: 2 vCPU / 4 GB RAM VPS (OCR is CPU-heavy), or managed app hosting plus a worker instance.
- Transactional email domain with SPF, DKIM and DMARC configured.

---

## 14. Data Migration (Notion Import)

**Scope:** existing order history, Sept–Dec 2026 books, about 1,000+ rows, including statuses and pay statuses.

### 14.1 Process

1. Dealer exports each monthly Notion database to CSV.
2. **Import wizard**: upload the CSVs, then map columns to fields (mapping saved), then a **dry run**.
3. **Normalisation** during import:
   - Name `Lastname, Firstname` → split into last and first.
   - Phone/email pulled from Notes where they were stored historically (regex extract, original notes preserved).
   - Product multi-select text → `order_products` via product aliases. Unknown values go to the unresolved list.
   - Agent name/code → user (create inactive placeholder users for unknown historical agents, with confirmation).
   - Source, status and pay status mapped to the configured lists.
   - The folder or month of the database is used as the `sale_date` fallback.
4. **Dry-run report**: rows parsed, per-month and per-status counts, duplicates (by account/order number), unresolved values and errors. Nothing is written until confirmed.
5. **Commit**: in a transaction per file, tagged `import_batch_id` so a bad import can be rolled back.
6. **Commission for imported orders** is **opt-in**. Options: (a) import as historical with no commission lines, or (b) generate lines once the rate cards are entered, in a "historical" mode. Default is (a), see §17.
7. **Verification**: per-month and per-status counts must match the Notion source exactly (acceptance test).

---

## 15. Build Phases & Milestones

### Phase 1 — MVP (core system)

| # | Deliverable | Depends on |
|---|---|---|
| 1.1 | Project setup, CI, staging, backups skeleton, SemVer/CHANGELOG | — |
| 1.2 | Auth, 3 roles, 2FA, permission scoping (policies + global scopes), audit log | 1.1 |
| 1.3 | Config lists (products, sources, statuses), settings | 1.2 |
| 1.4 | Order board: CRUD, filters, search, inline edit, bulk, saved views, daily install board, export, dedupe | 1.3 |
| 1.5 | PDF upload (single + bulk), extraction (text + OCR), parsers from samples, review queue | 1.4 + **sample PDFs** |
| 1.6 | Rate cards (effective-dated), tiers, multipliers, commission engine, month close, payouts, reports | 1.4 |
| 1.7 | Public website: CMS pages, pricing plans, lead form → leads inbox, SEO | 1.2 |
| 1.8 | Notion CSV import wizard | 1.3, 1.4 |
| 1.9 | Dashboards (all roles) | 1.4, 1.6, 1.7 |
| 1.10 | UAT against §16, production deploy, handover docs | all |

### Phase 2 — Reconciliation & automation

1. Inspire commission Excel import, pay-status matching, Missing Sales report, highlight view, variance check.
2. Notifications: new lead, install-tomorrow reminder (daily digest), status-change alerts, payout-paid notice to agents. Email first, SMS/WhatsApp optional (Twilio / WhatsApp Cloud API).
3. Advanced reports: ad spend entry/import vs sales and installs, cost-per-sale, cost-per-install by source.
4. Auto-suggest bonus multiplier when team thresholds are hit.

### Phase 3 — Optional (only if the dealer asks)

1. Customer-facing order status page (lookup by account number + postal code, rate-limited).
2. Agent recruitment / application page, feeding an applicant inbox.
3. Integrations: Meta Lead Ads webhook, Google Calendar install sync, public API.

---

## 16. Acceptance Test Plan

| ID | Test | Expected result |
|---|---|---|
| AT-01 | Super Admin edits homepage text and the 1 GiG price | Public site reflects both immediately (cache invalidated) on every page using that price |
| AT-02 | Agent A requests Agent B's order via UI, direct URL, API, export, file download and search | All return 404/403. No data, counts or names leak |
| AT-03 | Agent A dashboard totals | Include only Agent A's orders |
| AT-04 | Employee with `order_scope=assigned` | Sees only assigned orders, everywhere |
| AT-05 | Employee with `can_view_commission=false` | No commission amounts in board, drawer, reports or exports |
| AT-06 | Upload a real residential digital agreement | Name, account number, phone, email, address and products correctly pre-filled |
| AT-07 | Upload a scanned business agreement | Order number and products extracted via OCR. Unreadable fields left blank, not guessed |
| AT-08 | Upload an agreement with no phone, filename containing a number | Filename number offered as a marked suggestion |
| AT-09 | Upload the same agreement twice | Duplicate warning with a link to the existing order. Override requires a reason and is audited |
| AT-10 | Two orders, same customer name, different account numbers | No duplicate warning |
| AT-11 | Bulk upload of 20 mixed PDFs | Per-file statuses shown. Duplicates skipped by default |
| AT-12 | Installed order 1 GiG + PLUS by Agent A | Dealer commission, agent payout and dealer keeps match a hand calculation from the rate cards |
| AT-13 | Same order with agent = KM | Agent payout = 0. Dealer commission counted |
| AT-14 | Agent with a FACEBOOK-specific rate sells via FACEBOOK vs SALES CALL | Correct rate applied to each |
| AT-15 | Change Agent A's 1 GiG rate effective next month | Past months' payouts unchanged. New installs use the new rate |
| AT-16 | Order sold in October, installed in November | Commission appears in November |
| AT-17 | Team crosses 200 installs mid-month | Dealer lines for the month re-priced to Tier 2 (provisional). Agent payouts unchanged |
| AT-18 | ×2 FACEBOOK multiplier on Agent B for the month | Only Agent B's FACEBOOK lines doubled |
| AT-19 | Installed order in a paid month later cancelled | Negative clawback line in the current month, linked to the original |
| AT-20 | Business Internet set to `same_as_product = 1 GiG` | Pays at the 1 GiG rate for both dealer and agent |
| AT-21 | Monthly report for a sample month | Totals match a hand-checked spreadsheet to the cent |
| AT-22 | Notion import | Counts per month and per status match the source exactly |
| AT-23 | Daily install board, "Tomorrow" | Shows tomorrow's installs (business timezone), grouped by product, with counts |
| AT-24 | Lead form submission | Lead in inbox with timestamp and source page. Super Admin email received |
| AT-25 | Convert lead to order | Order pre-filled, lead set to Converted, linked both ways |
| AT-26 | Deactivate an agent | Cannot log in. Historical orders and commissions intact in reports |
| AT-27 | Audit log | Shows actor, timestamp and before/after for order, status, rate and payout changes |
| AT-28 | Backup restore drill | Staging restored from last night's backup, including PDFs, with data verified |
| AT-29 (P2) | Upload Inspire Excel | PAID / CANCELLED / CLAWBACK / MISSING set correctly. Missing Sales list excludes $0 lines and exports |
| AT-30 (P2) | Highlight view | Matched rows green, fallback matches amber, unknown rows red |

---

## 17. Open Questions & Spec Gaps

### 17.1 Original open questions (from the source spec)

| # | Question | Default if unanswered |
|---|---|---|
| Q1 | Domain name and hosting provider? | — (blocks deploy) |
| Q2 | Final homepage design/branding (logo, colours), or a clean template first? | Clean template, fully CMS-editable |
| Q3 | Commission rates | None in spec. Super Admin enters all rates after launch |
| Q4 | Should employees see commission amounts by default? | `false` (per-employee toggle) |
| Q5 | Notifications: email only, or SMS/WhatsApp too? | Email only in Phase 2 |
| Q6 | Sample agreement PDFs (residential, business scanned, 5G, mobile) | **Blocks deliverable 1.5.** Need ≥ 5 samples per type, plus edge cases |
| Q7 | Customer login/portal in Phase 1? | No |

### 17.2 Gaps found while enhancing the spec (need a decision)

| # | Gap / ambiguity | Recommended default |
|---|---|---|
| G1 | **Tier count unit**: installed *orders* or installed *product lines*? | Orders |
| G2 | **Payout month source**: the scheduled `install_date`, or the date status actually changed to Installed? | `install_date` at the moment the status flips to Installed (editable by Super Admin) |
| G3 | Does a tier upgrade apply **retroactively to all installs in the month** (Inspire's practice)? | Yes, whole month at the final tier |
| G4 | Can **agents change order status** (especially to Installed)? It drives their own pay | No. Employees and Super Admin only |
| G5 | Can employees **reassign the agent** on an order? | No. Super Admin only |
| G6 | Lead statuses: source lists 5 statuses but the stage mapping uses "Follow Up" | Include Follow Up (6 statuses) |
| G7 | Do **agents get access to the leads inbox** (assigned leads)? | Assigned leads only, if enabled per agent |
| G8 | **Cancelled before payout** vs **after payout**: void or clawback? | Void if the month is open and unpaid, clawback otherwise (§7.5) |
| G9 | **Flat-rate products**: flat amount global per product, or per rate card (can differ per agent)? | Per rate card (more flexible), with the product-level flat as fallback |
| G10 | **Mobile** commission: no fixed product value, so how is it paid? | Manual amount entered per order line |
| G11 | Multiplier scope: per agent + source + month only, or also per product? | Agent + month + optional source |
| G12 | **Business timezone** for "today/tomorrow" and month boundaries | Configurable. Confirm the dealer's province (e.g. `America/Toronto`) |
| G13 | Should **imported Notion orders** generate commission lines? | No, historical only, unless the dealer enters historical rates |
| G14 | **Data retention**: how long to keep agreement PDFs and PII after cancellation? | Configurable. Suggest 7 years for financial records, PDFs reviewed after 2 years |
| G15 | Is **2FA mandatory** for Super Admin? (source says optional) | Mandatory |
| G16 | Account number format: `099-xxxx-xxxx` exact or variable length? | Store digits normalised and validate loosely, pending samples |
| G17 | Who can **delete** orders: Super Admin only? | Yes, soft delete only |
| G18 | Does the monthly price on an order affect commission anywhere? | No, informational only |

---

## 18. Glossary

| Term | Meaning |
|---|---|
| **Super Admin / KM** | The dealer, K M Shahriar Hossain. Agent code `KM` |
| **Agent** | Sub-dealer/rep selling under the dealer, paid per installed product |
| **Employee** | Staff processing orders and leads |
| **Inspire Wireless** | Master dealer that pays the dealer's commission and issues the monthly Excel report |
| **Agreement PDF** | Rogers-issued signed customer agreement (residential digital, or scanned business OASYS) |
| **OASYS** | Rogers business order system. Business agreements are scanned images (OCR required) |
| **Install month** | Month in which an order is installed. Determines the payout month |
| **Dealer commission** | Paid by Inspire to the dealer, per product, at the monthly tier rate |
| **Agent payout** | Paid by the dealer to the agent, per product, from the agent's rate card |
| **Dealer keeps** | Dealer commission − agent payout |
| **Tier** | Dealer rate level for the month, based on the team's installed count |
| **Clawback** | Commission reversed after an installed order cancels or disconnects. Recorded as a negative line |
| **Pay status** | Reconciliation result per order: PAID / MISSING / CANCELLED / CLAWBACK |
| **Missing Sale** | Installed order absent from Inspire's commission file |
| **Rate card** | Per-person, effective-dated set of per-product (and per-source) rates |
| **Month close** | Locks a month's commission lines and freezes its tier |

---

*End of specification — v2.0.0*