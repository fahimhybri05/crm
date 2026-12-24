# Sales Orders CRM: Data Analysis and Implementation Plan

2026-12-15. For the development team and the business owner.

This document checks `docs/CRM_PLAN.md` against the September and October 2026 order exports, then sets the build order. `CRM_PLAN.md` remains the product scope. `CLAUDE.md` decides the stack (NestJS, Next.js, PostgreSQL or MySQL) and the engineering rules. Customer details are left out on purpose.

## 1. Summary

- The product plan is sound, and its headline numbers match the data. Its migration rules need correcting before anyone writes the schema.
- **55 installed orders have missing commission, and 53 of them were installed more than 30 days ago.** They can be chased now, without waiting for the CRM.
- `PAY2` most likely means "second pay period", not "second installment". The planned mapping would count 31 unpaid orders as paid.
- The `K#######` values stored as business account numbers appear to be order numbers.
- The exports contain no commission amounts. No report can show missing dollars until amounts or provider statements are supplied.
- There is no data for sales in November or December. Those months must be imported before the spreadsheets are retired.

**Build order:** decisions, foundation, import, orders, payouts, dashboard, go-live.

## 2. What the data shows

### Confirmed

| Measure | September | October |
| --- | --- | --- |
| Orders | 330 | 295 |
| Installed / cancelled / scheduled | 297 / 33 / 0 | 259 / 34 / 2 |
| PAID, share of all orders | 248 (75%) | 231 (78%) |
| PAID, share of installed orders | 84% | 89% |
| Any MISSING | 41 | 32 |
| Any CLAWBACK | 9 | 3 |
| PAID rate, Sales call / Facebook | 78% / 70% | 86% / 71% |
| Cancel rate, Sales call / Facebook | 9% / 13% | 7% / 15% |

- Each `_all.csv` contains exactly the same rows as its partner. Import one file per month.
- No account number appears twice within or across the two months.
- No order has an install date before its sale date, and none lacks a sale date.
- One agent, SAIFUL, is credited with 535 of 625 orders (86%).

### Missing commission

The 73 MISSING orders are not all the same problem:

| Service status | Orders | Meaning |
| --- | --- | --- |
| Installed | 55 | Likely recoverable. Dispute these. |
| Cancelled | 16 | Not owed, as the owner confirmed. Import as `void`. |
| Scheduled | 2 | Not due yet. Confirm the install first. |

Of the 55 installed, 30 were installed 61 to 90 days ago, 23 were 31 to 60 days ago, one is under 30 days and one has no install date.

Two products stand out: 5G (8 of 15 orders missing) and orders with a `K` number (8 of 20 missing, 7 of 20 cancelled).

### Where the product plan needs correcting

| # | Plan says | Data shows | Change |
| --- | --- | --- | --- |
| 1 | `MISSING, PAY2` = first installment paid, second missing | All 31 rows were installed on or after Sep 29; 30 were installed in October. No row reads `PAID, PAY2`. | Treat as one missing payment expected in pay period 2, once confirmed. The plan's mapping would also break its own sign-off, giving 279 paid orders instead of 248. |
| 2 | Business accounts match `K#######` | All 20 are in October, which has no Order Number column. In 2 rows the note calls the same value the order number. September notes also use `K` for order numbers. | Import as the order number, leave the account blank and open an exception, once confirmed. |
| 3 | 10-digit values are an account format | All 5 begin with a Canadian area code (236, 431, 519, 709). | Probably phone numbers. Open an exception; do not save as an account. |
| 4 | Legacy rows fit the two state machines | 16 cancelled + missing, 2 scheduled + missing, 12 installed + cancelled payout, 1 cancelled + pending, and 3 `RENEW` rows do not fit. | Load them as opening balances (section 3). |
| 5 | R7 blocks any second order on an account | Renewals and later add-ons normally reuse an account. | Block accidental duplicates; allow a linked renewal or add-on. |
| 6 | About 91 late-September rows lack contact data | 91 lack an order number, 86 lack both phone and email, and 84 lack all three. The first is dated Sep 4. | Use these counts for sign-off. |
| 7 | 13 October notes lost dollar amounts | 9 notes show the damaged activation credit. | Re-enter from the agreements. |
| 8 | October contact data can be matched | October has no phone or email column; 25 notes contain a phone number. | Missing contact must be a warning, not an error. |
| 9 | Payout enum has `pending`, `partially_paid` | The plan's own state diagram uses `expected`. | Use the states in `CLAUDE.md`. |
| 10 | PDF intake extracts agreement text | All 17 sample PDFs have no extractable text. None matches an order by its filename number. | PDF intake needs OCR. Keep it in Phase 2. |

Other cleanup the importer must handle: 70 names ending in `(1)`, 239 address cells with line breaks, 26 blank addresses, 8 blank account numbers, 1 blank product, 2 blank payout values, and one install date with a time and zone. Three September rows have a phone or account number in the order number field.

### Privacy finding

One September note appears to contain a customer's login details and a date. Remove it from the source and have the password changed if it is real. The importer must detect notes like this and keep the value out of both `notes` and the stored raw row.

`CRM_PLAN.md` also contains customer names and phone numbers. Replace them with invented examples before the first commit.

## 3. Design decisions

Items marked **decided** were settled by the owner on 2026-12-15. Items marked **confirm** depend on the open questions in section 6. The rest are recommendations.

1. **Opening balances.** Each migrated order gets one service event and one or more payout events marked `origin = legacy_import`. They record the spreadsheet's state without passing through the transition rules, and keep the original text. Contradictions also open an exception. Normal transition rules apply from then on.
2. **One commission status, many ledger events.** The order holds a single current status; amounts and pay periods live on events. `pay_period` is a column, so `PAY2` needs no status of its own. **Confirm.**
3. **Separate identifiers.** Account number, order number and BAN are separate typed fields. An unrecognised value is stored as entered on the import row and raises an exception.
4. **Duplicate rule R7.** Block a second order on the same account unless the user links it to the earlier order as a renewal or add-on. **Decided.**
5. **Amounts are optional.** A missing amount is `null`, never zero. Reports show counts, plus how many orders have no amount.
6. **Attribution is explicit.** Store the credited agent, the portal login and the rule used. When the login and the credited agent differ, an admin chooses who gets the credit; the system never decides. 13 October notes have such a mismatch. They import with the spreadsheet's agent and open an exception. **Decided.**
7. **Product and segment are separate.** Business orders are recorded as `1.5GIG`, so the product name cannot identify them. Store customer type separately.
8. **Contact data.** A new order needs both phone and email before it can be booked; a draft can be saved without them. **Decided.** Imported orders may lack them and open an exception instead.
9. **Cancelled orders marked MISSING** were not owed commission. Import all 16 as `void`, keep the original text, and leave them out of missing totals and disputes. **Decided.**
10. **Unconfirmed values stay neutral.** Until confirmed, `PAY2` orders count as missing and not paid, `K` numbers are saved only on the import row, and `RENEW` orders are flagged as renewals with commission under review. All three open exceptions.

## 4. Build plan

Each milestone starts when the previous gate passes, except where work is marked parallel.

### M0. Decisions and immediate actions

- Get answers to the open questions in section 6.
- Build a dispute list of the 55 installed orders with missing commission and assign an owner.
- Obtain exports for sales from November onward and one provider commission statement (PDF or email).
- Remove the login details, clean the examples in `CRM_PLAN.md`, then initialise git.

**Gate:** the dispute list has an owner and the repository is clean of personal data. `PAY2`, `K` numbers and `RENEW` may stay open during M1 and the staging import, but they block the production import.

### M1. Foundation

- Monorepo, CI (Docker comes later, at the owner's request), `VERSION`, `CHANGELOG.md`.
- `packages/domain`: both state machines, normalizers and validators, with unit tests.
- Schema and migrations: reference data, customers, addresses, accounts, orders, lines, events, exceptions, imports, audit and outbox.
- Sign-in, 2FA, roles and permissions, audit log, personal-data masking.
- Backups, with one successful restore.

**Gate:** every role is tested, each write is audited, and event and audit rows cannot be edited or deleted by the app's database role.

### M2. Import and migration

- Upload, parse, map, normalize, validate and match, preview, commit, rollback.
- Header, product and agent alias tables; configurable legacy payout map.
- Notes parser, including detection of login details.
- Exception queue with assignment.
- Trial import of both months on staging.

**Gate:** the sign-off checks in section 5 pass, and importing the same file twice changes nothing.

### M3. Orders, customers and agents

Can start in parallel once the M1 API and contracts are stable.

- Shared table with server-side filters and saved views.
- Order list, detail with timeline, create form, and transition actions.
- Customers with duplicate detection and merge; agents, aliases, sources and products.

**Gate:** an admin can create an order and take it from booked to installed without using a spreadsheet.

### M4. Payouts and reconciliation

- Payout ledger, rules R1 to R8, nightly job.
- Missing-commission board by age, dispute workflow, clawback register.
- Manual payout entry first. Then provider statement intake: statements arrive as PDF or email, so data must be extracted and reviewed by a person before matching. This part is blocked until a sample arrives; a scanned PDF would also need OCR.

**Gate:** the board shows the 55 installed orders, adjusted for any resolved since export, separately from the 18 cancelled or scheduled ones. At least 95% of a sample statement matches automatically.

### M5. Dashboard and reports

- KPI tiles, daily orders, payout funnel, missing-commission aging, agent scorecard, using Apache ECharts.
- Five standard reports with CSV and XLSX export.
- Show PAID rate against installed orders as the main figure, with the share of all orders beside it.

**Gate:** every figure equals the order list under the same filters.

### M6. Go-live

- Import the remaining months, triage exceptions, train admins, run acceptance tests.
- Take a backup, run the final import, then make the spreadsheets read-only.

**Gate:** admins complete a full month's import without developer help, and the owner signs off the counts.

### Schedule

`CRM_PLAN.md` targets go-live on 2027-03-12, assuming two developers, part-time QA and a 2027-01-04 start. That estimate was made for a Laravel API, so the team should re-estimate it for NestJS at the end of M0. If time runs short, defer statement matching, customer merge and scheduled reports. Do not defer audit, backups, import rollback or masking.

## 5. Migration sign-off

| Check | September | October |
| --- | --- | --- |
| Orders | 330 | 295 |
| Installed / cancelled / scheduled | 297 / 33 / 0 | 259 / 34 / 2 |
| Orders with a paid event | 248 | 231 |
| Orders marked missing in the source | 41 | 32 |
| Orders marked clawback in the source | 9 | 3 |

Expected exceptions on the first run. One order can appear in several rows:

| Exception | Orders |
| --- | --- |
| No phone or email, September | 86 |
| No phone or email column, October | 295, less any contact recovered from notes |
| `PAY2` meaning unconfirmed | 31 |
| `K` number in the account field | 20 |
| Cancelled + missing (imported as `void`, for information) | 16 |
| Login or representative differs from credited agent | 13 |
| Installed + cancelled payout | 12 |
| Blank account number | 8 |
| Account format not recognised (5 ten-digit, 3 with prefix 014, 031 or 039) | 8 |
| Installed + clawback, excluding rows that also say cancelled | 7 |
| `RENEW` meaning unconfirmed | 3 |
| Scheduled + missing | 2 |
| Blank payout status | 2 |

Open one grouped exception for October contact data, not 295 separate ones, or the queue will be unusable on day one.

## 6. Questions for the business owner

### Answered on 2026-12-15

These answers are provisional. Each is stored as versioned policy and can be changed without a release; see `docs/adr/0001-changeable-business-policy.md`.

| Question | Answer |
| --- | --- |
| Can one account have several orders? | Yes, if linked as a renewal or add-on |
| Who gets credit when the login and the folder differ? | An admin decides each time |
| Is commission owed on cancelled orders marked MISSING? | No |
| Which contact fields must a new order have? | Phone and email |
| Does the provider send a commission statement? | Yes, as PDF or email |

### Open

**Blocking the production import** (the owner is not sure; ask the provider or whoever maintained the spreadsheets)

1. Does `PAY2` mean the payment was expected in the second pay period? The data suggests yes.
2. Are `K#######` values order numbers? **Confirmed by the owner on 2026-12-22: yes.** They are the business portal's (OASYS) order numbers; the business account number is not on the OASYS confirmation. Where the business account number is kept is still open.
3. What does `RENEW` mean for commission: a different rate, or none?

**Blocking M4**

4. Please supply a sample commission statement. **Still open on 2026-12-22, and now blocking the Inspire reconciliation of spec §8 (M7).** Decided so far, to build when a sample arrives:
   - Column mapping per sender, remembered, so a changed layout needs no code.
   - Matching by account or order number, then phone, then by hand.
   - A $0 line sets its pay status from two keyword lists in Business rules: cancelled (such as "cancel", "cxl") and clawback (such as "disconnect", "chargeback"), case ignored. A $0 line that matches neither is listed as "$0, no reason" for review, never as paid or missing.
   - A negative line is a clawback. An order installed in the month and absent from the file is missing; $0 lines are listed separately in the Missing Sales report.
   - Matching only previews. The Super Admin applies the changes in one step; each is an audited commission event tagged with the import, and re-running an import changes nothing already applied.
   - **Built in 0.27.0 on synthetic files (ADR 0015).** A $0 line marked cancelled is listed for review rather than voided, because no allowed commission step voids an expected payment by hand. Check the build against the first real statement.
   - Gaps to close with the sample: the column names and whether the header row moves; how a business line shows (short name, phone only); whether one order can have several lines; the memo wording for cancels and clawbacks; the amount format (sign, currency, thousands separators); and which month a line belongs to.
5. How much commission is due per product? Is there a deadline for disputing a missing payment?

**Before go-live**

6. Where are the orders sold since November 1?
7. How long must customer data be kept after a cancellation? The answer also sets the retention of agent applications and of the order status page's lookup log (`status_lookups`, added in 0.21.0). That log holds keyed hashes of the account number and the visitor's IP address; only the last hour is ever read, but the table is append-only, so purging it needs a migration that swaps its append-only trigger for one allowing only that purge (planned with M8c). **Built in 0.23.0 with the spec's periods as defaults (ADR 0013): customers 7 years after their last order ended, leads 2 years, applications 1 year, files 2 years, imports 7 years, lookup log 30 days. The scheduled purge is off until switched on; the periods still need the business's confirmation.**
8. What does `Ref` mean? All Sales call and Referral rows say Yes; Facebook rows are split 42 Yes, 74 No.

## 7. Main risks

| Risk | Response |
| --- | --- |
| A wrong `PAY2` mapping overstates paid orders | Keep the mapping configurable and block the production import until it is confirmed |
| Dispute deadlines pass during development | Work the dispute list in M0 |
| The exception queue is too large to use | Group by cause, sort by money at risk, allow bulk resolution |
| Admins keep using spreadsheets | Import recent months before go-live, then make the sheets read-only |
| Personal data leaks through the repo, logs or raw rows | Git-ignore exports, use synthetic fixtures, mask by role, restrict and expire raw rows |
| No statement sample arrives | Ship manual payout entry first; add matching later |

## 8. Deferred: infrastructure drivers (M10b)

Decided on 2026-12-23: not built now. Phase 1 runs on one server with local files and the database for jobs and search (ADR 0003), and none of the triggers below has happened yet. This section keeps the design so the work can start when one does.

**Rule for every driver:** data and services stay local by default. A remote driver is used only when its settings are in `.env`; with nothing set, the CRM runs exactly as it does today. Switching needs no code change. Each driver ships as its own release, with its variables in `.env.example`, steps in `docs/DEPLOYMENT.md` and an ADR that supersedes the matching row of ADR 0003.

| Driver | Add it when | Today | Settings that switch it on | New package |
| --- | --- | --- | --- | --- |
| S3-compatible file storage (AWS S3, MinIO, Backblaze, and so on) | Files must live off this server, or more than one server needs them | Local disk in `FILE_STORAGE_DIR`, copied by `pnpm db:backup` | `S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | `@aws-sdk/client-s3` |
| Redis + BullMQ jobs, shared rate limits | A second API or worker process runs, or jobs need sub-second starts | The worker polls the database every 2 seconds (`api/src/worker.ts`, `JobsService`); rate limits live in the one API process | `REDIS_URL` | `bullmq`, `ioredis` |
| Meilisearch | Order or customer search is slow, or must forgive spelling mistakes | Indexed `search_text` queries in the database | `MEILI_URL`, `MEILI_KEY` | `meilisearch` |

### What each one needs

1. **S3 storage.** Lowest effort: `api/src/files/storage.ts` already has the `FileStorage` interface (`put`, `read`, `remove`), so this is a second implementation chosen from the settings. Keys and SHA-256 stay as they are in `stored_files`. Needs:
   - a one-off batched job that copies existing files from disk to the bucket and checks each SHA-256 before the disk copy is removed;
   - bucket versioning and off-site replication, as CLAUDE.md asks for object storage;
   - `pnpm db:backup` to stop copying files once they are in the bucket.
2. **Redis + BullMQ.** Jobs run from the database today, so there is no queue interface yet; one has to be cut out of `JobsService` first. The database stays the source of truth:
   - the outbox relay hands rows to BullMQ queues (imports, emails, nightly rules, agreement reading), with 5 attempts and a dead-letter queue shown in the admin;
   - every job can be rebuilt from the database;
   - `@nestjs/throttler` moves to a Redis store, so rate limits hold across API processes;
   - Redis runs with AOF on.
3. **Meilisearch.** Search is a `search_text contains` filter written into several readers (orders, customers, leads, applicants, public services), so a search interface has to be extracted first. Index names and numbers only: customer name, account number, order number, postal code and city. Phone and email stay out of the index, so it never holds contact details. Masking for Data Entry and agents still applies to results. A retention purge or a customer purge removes the record from the index, through the outbox.

### Testing

Like PostgreSQL and MySQL, each driver is tested against a real temporary server started by the tests, installed natively with no Docker. Redis is installed on the development machine. MinIO and Meilisearch are not yet; install them before building those drivers.

## 9. What is left (as of 0.28.0, 2026-12-23)

Everything in the client spec (`docs/NEW_PLAN.MD`) up to M10a is built. This is the list of what remains, by what it waits for. Update it when an item is done or decided.

### Can be built now

Gaps found on 2026-12-23 by checking `docs/NEW_PLAN.MD` section by section against the code. They are grouped into M11 releases; mark each one done here when it ships.

**M11a: order board and agreements (§5, §6)**

- Done in 0.29.0: board search by phone (any format) and email for users who may see contact details; sort by install date; the agreement's raw text and a field-by-field comparison with the order (Super Admin, audited); reading a confirmed agreement again, kept beside the order without changing it.
- Not built: clicking a field on the review screen to show where it was found in the PDF (§6.5 says "where feasible"). The text layer has no positions the parser keeps, and scans have none at all.
- Done in 0.29.0 too (approved by the owner on 2026-12-23): a mobile line holds its plan name, and mobile commission is an amount typed per line (G10), commission mode `manual` (ADR 0008 addendum).

**M11b: dashboards per role (§10.1)**

Built in 0.30.0 as the dashboard's "Today" row: installs today, tomorrow and past due; leads new, due today and overdue; the month's tier with progress to the next, dealer, agent payouts, kept, lines without a rate and the top five agents; an agent login's own pay this month. Open exceptions were already on the dashboard. Still open: an agent's cancellation count on the desktop dashboard, and the payout history inline (it is one click away on the pay statement). The list below is what was found missing before 0.30.0.

- One dashboard serves everyone. Missing for the Super Admin: installs today and tomorrow, the current tier with progress to the next, the provisional commission summary (dealer, agent payouts, kept), top agents by installs and payout, leads waiting (New, overdue follow-up), the "rate not set" count and past-due Scheduled orders.
- Missing for employees: today's and tomorrow's installs, orders needing follow-up, new and assigned leads, and commission widgets only with `can_view_commission`.
- Agents have the `/m` app; their desktop dashboard should show the same own figures (sales, installs, earnings pending and paid, payout history, upcoming installs, cancellations and clawbacks).

**M11c: reports (§10.2)**

Built in 0.31.0: the Reports page with the monthly summary by order type, cancellation and clawback rates by agent, source and product, and the lead funnel by source and service; CSV and Excel downloads of every report table; "(inactive)" on deactivated agents, sources and products in reports. Not covered: the ad performance and agent pay pages keep their own CSV downloads without an Excel copy. The list below is what was found missing before 0.31.0.

- Monthly summary by order type, with a conversion rate (sales to installs).
- Cancellation and clawback rates by agent, source and product.
- Lead funnel: leads, contacted, converted, by source and service.
- Every report exportable to CSV and XLSX; today only orders, ad performance and agent commission export.
- Deactivated agents shown as "(inactive)" in reports (§3.5 rule 5); today only rate cards mark them.

**M11d: sign-in and audit (§3.5, §13.1)**

- Self-service password reset (`/auth/password/forgot` and `/reset`) with a token that expires after 60 minutes; today only an admin can reset access.
- (Already built, found while checking: an account locks after 10 failed sign-ins.)
- The session idle timeout is fixed at 1 hour; the spec wants it configurable.
- The audit log stores the IP but not the user agent (§3.5 rule 4).

**M11e: operations and handover (§13.3, §13.4)**

- Backup retention of 30 daily and 12 monthly copies (today: 30 days), plus the off-site copy below.
- Runbooks for re-running an extraction and closing a month, and an architecture document for the handover package; only `restore-log.md` exists.
- Log rotation for the systemd services, and error tracking with personal data scrubbed (Sentry or similar, off until its DSN is in `.env`).
- Dependency scanning (`pnpm audit`) as part of CI.

**Deliberate differences from the spec**

- Agreement PDFs download through a permission-checked, audited streaming endpoint instead of a ≤ 5-minute signed URL (§13.1). No URL to the file ever exists, which meets the spec's intent; a signed URL comes with the S3 driver (§8).
- The parser regression suite (§6.3 rule 6) runs on synthetic agreements; real samples stay in `resources/` and are never committed.
- Lighthouse ≥ 90 and TTFB < 400 ms for the website (§4.5, §13.2) are measured on the production host, not in development.

**Other**

- **Google Calendar install sync (M10c).** Each scheduled install becomes a calendar event that moves when the install date changes. Off until the Google keys are in `.env`; which customer details go to Google is decided before it is switched on.

### Waits for the dealer's accounts

- **Meta Lead Ads webhook.** Leads from Facebook and Instagram lead forms arrive in the Leads inbox by themselves. Needs the dealer's Meta app and its keys in `.env`.

### Deferred until needed

- **S3 file storage, Redis + BullMQ jobs, Meilisearch search.** Not needed on one server at today's volume. Design, triggers and settings are in §8.

### Waits for the business owner

The questions are in §6 ("Open"); each blocks or limits something already built:

| Question | What it holds back |
| --- | --- |
| Meaning of `PAY2` (question 1) | A `PAY2` order is never counted as paid; the legacy mapping stays behind config `legacy_payout_map` |
| Meaning of `RENEW` for commission (question 3) | Whether a renewal earns a different rate or none |
| Meaning of `Ref` (question 8) | Nothing is built on it |
| Commission due per product, and a deadline for disputing a missing payment (question 5) | Rate cards hold the amounts the business enters; no dispute deadline is enforced |
| Where the orders sold since November 1 are (question 6) | Those months are not imported |
| How long customer data must be kept (question 7) | The retention purge is built but switched off (Business rules, `retention.enabled`) |
| A real commission statement from Inspire (question 4) | Statement reconciliation (0.27.0) is built and tested on synthetic files only; its column mapping and memo keywords must be checked against the real layout |
| How a partial payment is represented (CLAUDE.md, "Unconfirmed business rules") | A payment below the expected commission is only flagged, never recorded as partly paid |

### Before go-live

- **Restore test.** A monthly automated restore into a scratch database, with row counts and checksums, logged in `docs/runbooks/restore-log.md` (CLAUDE.md, "Backup and reliability"). A backup never restored counts as broken.
- **Off-site backups.** Continuous WAL archiving (or MySQL binary logs) and nightly base backups to off-site storage, encrypted, with the targets RPO ≤ 15 min and RTO ≤ 1 h.
- **CI.** No CI runs yet; `pnpm lint`, `pnpm typecheck` and `pnpm test` on both databases should run on every push.
- **Docker** comes later, when the owner adopts it; every setting is already an environment variable.

## Method and limits

Both months were read with a CSV parser and compared with their `_all.csv` copies. Ages are measured to 2026-12-15 and assume the export's payout status is still current. The meanings of `PAY2`, `K` numbers and 10-digit values are inferred from patterns, not confirmed. PDFs were tested for extractable text and filename matches only; their contents were not reviewed.
