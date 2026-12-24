# Changelog

This project follows [Semantic Versioning](https://semver.org).

## [0.32.0] - 2026-12-24

### Changed

- Two-factor sign-in is each user's choice (owner's decision, ADR 0016). No role requires it any more: Super Admin, Admin and Finance users can turn it off on their Account page like everyone else, with their password and a current or recovery code. Users who have it keep it until they turn it off.

### Added

- Users page: **Two-factor by role**, for users with `users.manage`. Requiring it again for a role makes its users without two-factor set it up at their next request, and they cannot turn it off. Each change is audited (`role.two_factor_changed`, with the role and the old and new value).
- `api`: `PUT /roles/:code/two-factor` (`{ required }`, needs `users.manage`; returns the role). Setting the value the role already has changes nothing.

### Security

- A Super Admin without two-factor is protected by the password alone; a stolen password is then enough to take over the CRM. To require two-factor again for Super Admin, tick it under Users, Two-factor by role.

### Upgrade

1. Take a backup: `pnpm db:backup /home/fahim/crm-backups`.
2. Run `pnpm db:deploy`. Migration `20261224120000_two_factor_optional` sets `roles.requires_two_factor` to false on every role (an UPDATE of a few rows; no schema change, no lock risk).
3. Rebuild and restart (`./run.sh`).
- Rollback: on the Users page tick Super Admin, Admin and Finance under Two-factor by role, or run `UPDATE roles SET requires_two_factor = true, version = version + 1 WHERE code IN ('super_admin','admin','finance');`, then deploy 0.31.0 again. Nothing else is stored differently.

## [0.31.0] - 2026-12-24

### Added

- Reports page (spec §10.2), in the side menu under Dashboard, for users with `reports.view`. The sale-date range is kept in the address (the last six months by default):
  - **Monthly summary by order type:** orders sold, installed and cancelled per sale month and order type, with the conversion rate (installed divided by sold).
  - **Cancellations and clawbacks** by agent, source or product: cancel rate (cancelled divided by sold) and clawback rate (installed orders whose commission was taken back, divided by installed), next to the paid rate. By product, the counting is now done by the database instead of reading every order line.
  - **Lead funnel** by source or service, for users who also see leads: leads that arrived in the period, those contacted (now in the working or converted stage; closed leads are not counted) and those converted to an order that still exists, with both rates. The source is the website campaign source (utm_source), else "Website" or "Added by hand". At most 50 rows; the rest are added up as "Other". The chosen grouping of each table is kept in the address.
  - Each table downloads as CSV or Excel for users with `reports.export`. Every download is audited (`reports.exported`, with the report, period and row count, never customer data).
- Deactivated or removed agents, sources and products are marked "(inactive)" in reports (spec §3.5 rule 5): the dashboard and Reports breakdowns, the Commission month agents and payouts, the dashboard's top agents, the agent commission CSV and the new downloads.
- `api`:
  - `GET /orders/install-counts`: the dashboard's install counts (today, tomorrow, past due), counted on the server; the "Installs still to do" card no longer downloads the orders.
  - `GET /reports/monthly`, `GET /reports/lead-funnel` (also needs `leads.view`), `GET /reports/export.csv` and `GET /reports/export.xlsx` (`report`: monthly, breakdown, lead-funnel, status-counts or daily).
  - `GET /reports/breakdown` rows gain `inactive`, `cancelled`, `cancelRate` and `clawbackRate`.
  - `GET /commission/months/:month` agents and `GET /commission/months/:month/payouts` items gain `inactive`.

### Upgrade

- No migration and no new settings. Rebuild and restart the API and the admin app (`./run.sh`).
- Rollback: deploy 0.30.0 again; nothing is stored differently. Programs reading the new fields must tolerate their absence then.

## [0.30.0] - 2026-12-24

### Added

- Dashboard: a "Today" row above the filters, per role (spec §10.1). Each card shows only for users allowed to see it:
  - **Installs still to do** (anyone who sees orders, within their own orders): open orders (booked or scheduled) to install today and tomorrow, and those whose install date has passed, linking to the install board. An order marked installed leaves the count.
  - **Leads waiting** (users who see leads): new leads, follow-ups due today and overdue, linking to the inbox.
  - **This month's commission** (users who see dealer figures): the provisional or final tier with the installs left to the next tier, dealer commission, agent payouts and what the dealer keeps, the count of lines without a rate, and, for users who see every order, the top five agents by installs with their payout.
  - **Your pay this month** (a login that belongs to an agent): earned, taken back and still owed, linking to the pay statement.
- `api`: `GET /commission/months/:month` returns `nextTierAt`, the install count the next tier starts at (null at the top tier or once the month's tier is final). Its `installCount` now counts in the unit of the month's own business rules, as the tier does; before, a past month was counted in today's unit.

### Fixed

- Orders: "Commission typed per line" and its "Change amounts" dialog said amounts are per unit. They now say that Business rules decide whether an amount is for the whole line (the default) or per unit, and whether the month's multiplier applies to the agent's amount. The API note of `GET /commission/orders/:id/lines` says the same.

### Upgrade

- No migration and no new settings. Rebuild and restart the API and the admin app (`./run.sh`).
- Rollback: deploy 0.29.0 again; nothing is stored differently.

## [0.29.0] - 2026-12-23

### Added

- Mobile commission typed per order line (spec §17 G10, approved by the owner on 2026-12-23; ADR 0008 addendum). A product can now find its commission "Typed on each order line" (mode `manual`). On an order with such a product, the Super Admin sees "Commission typed per line" and types the agent's and the dealer's amount. Until typed, the line earns $0 and counts as rate not set. A new amount replaces the line's commission (voided in an open month, taken back in the current month when its month is closed). Two new Business rules (Commission lines) say how the amounts are read: "for the whole line" (default) or "per unit", and whether the month's multiplier applies to the agent's typed amount (default: it applies). A product switched to typed amounts keeps the card prices already written on its orders until an amount is typed, except where a line is written again from another card (a dealer tier change) or by "Recalculate month": such a line waits at $0, rate not set, until an amount is typed. A typed amount does not change with the dealer tier. Changing the rule "for the whole line" or "per unit" replaces typed lines in open months, as any other change does. A product switched back to card prices reads its card again. Every change is audited. No product may copy its rate from a manual product. A customer purge also blanks the plan names of the customer's order lines.
- Order lines hold a plan name (`detail`), entered on the new-order form for products of the new category "Mobile" and shown with the products on the order. An order whose products are all mobile gets the order type "Mobile".
- `pnpm db:seed` adds a product "Mobile" (category mobile, mode manual) to databases that lack it; it changes nothing else.
- Orders: "What the agreement says" on an order with a signed agreement (spec §6.3 rules 4 and 7). When asked, it shows the text read from each agreement (from the text layer or by text recognition) and the parser version. It also lists every field where the reading differs from the order: customer name, account number, order number, phone, email, service address and sale date. A field the reading did not find is never listed. "Read again" has the worker read the stored PDF again with the current parser. The new reading is added beside the earlier ones, and neither the order nor the confirmed agreement changes from it. A PDF removed under the retention rules cannot be read again, and a reading in progress when such a purge runs is blanked with the rest. Viewing the text and asking for a reading are audited.
- `api`:
  - `GET /orders/:id/agreements` and `POST /orders/:id/agreements/:itemId/reread`, with the new permission `agreements.inspect`, granted to the Super Admin only.
  - `GET /commission/orders/:id/lines` and `PUT /commission/orders/:id/lines/:lineId`, with permission `commission.rates`.
  - `lines` in order details, and `detail` on the order lines of `POST /orders`.
  - Errors `agreement_file_removed` and `not_manual_line`.
- Your account: "Turn off two-factor" for users whose roles do not require it (spec §13.1). It asks for the password and a current app code or an unused recovery code. Turning it off removes the secret and the recovery codes, signs out the user's other sessions and is audited (`auth.two_factor_disabled`). A wrong password or code counts towards the account lockout. Users whose role requires two-factor (Super Admin, Admin and Finance by default) see that it stays on. New endpoint `POST /auth/two-factor/disable`, error `two_factor_mandatory`, and `twoFactorRequired` in the session.
- Orders: sort by install date ("Installs soonest first", "Installs latest first"). Orders without an install date come last either way, on both databases.

### Changed

- Order search also finds the customer's phone number in any format (at least 4 digits) and the email address (text with "@") (spec §5.4), for users who may see contact details. Each order found that way is audited ("orders.contact_searched", without the search text). For users with masked contacts and for API tokens, search covers name, account number and order number only, as before, so a search can never reveal a hidden phone number or email. Exports and counts use the same search. The contact columns have no index for this kind of search, as the name search has none; at today's volume that is fast enough.

### Upgrade

1. Back up the database (`pnpm db:backup <folder>`).
2. Run `pnpm db:deploy`. Both migrations are additive:
   - `20261223190000_agreement_reread` adds `agreement_items.reread_requested_at` and `reread_error`, an index on `orders (install_date, id)`, and the Super Admin's new permission.
   - `20261223200000_manual_commission` adds the value `manual` to the commission mode, `order_lines.detail`, `agent_amount_cents` and `dealer_amount_cents` (with a CHECK that amounts are between $0 and $1,000,000), and `commission_lines.manual`.
3. Optionally run `pnpm db:seed` to add the "Mobile" product. It is created with typed amounts, which blocks a plain rollback (step 5).
4. Rebuild and restart the API, the worker and the admin app. No new settings or dependencies.
5. Rollback:
   - Before any product is set to "Typed on each order line" (the seeded "Mobile" product is), deploy 0.28.0 again; it ignores the new columns.
   - **Once any Business rules version is saved with 0.29.0, 0.28.0 cannot start using it**: the version holds `commission.manualAmounts`, which 0.28.0 refuses when it loads the policy in force. Restore the backup from step 1, or save no Business rules version while on 0.29.0.
   - Once a product uses it, 0.28.0 cannot read that product's mode. Set the product back to another mode first, or restore the backup from step 1.
   - A reading asked for and not yet done is left undone.

## [0.28.0] - 2026-12-23

### Added

- Commission statements: the upload form asks which provider the statement pays for ("Pays for"), from the providers orders are booked with; Rogers stays the default. The list shows it in a "For" column. New endpoint `GET /reconciliation/providers`.
- Commission statements have their own retention period (ADR 0013, ADR 0015): Business rules > Personal data retention > "Commission statements: months after upload", 24 by default and at least 12. On the Data retention page, "Commission statements" lists those due. A purge removes the file and blanks the text of every row; amounts, matches and what applying did stay. A purged statement says so on its page, shows no plan (its memos are gone) and can no longer be mapped, matched or applied. Purging is still off until switched on.

### Changed

- Commission statements: a totals line ("Total", "Sub-total", "Grand total", "Total for October") that names no account, order number or phone is not read as a payment. It counts as "Not counted" (before: "No amount") instead of as a row without an order.
- Commission statements: in the order number column, an order number Excel saved as a number (10 to 12 digits, leading zeros lost) is read as the 13-digit order number. A wireline account saved as a number is still read as the account.
- Commission statements: the plan's lists (changes, to review, missing) are read from the server a page at a time. **Breaking API change** (read-only API token clients included): `GET /reconciliation/imports/:id` now returns `plan` as counts only (`paid`, `clawedBack`, `variances`, `reviews`, `unchanged`, `missing`, `markMissing`, `zeroLines`); the orders are listed by the new endpoints `GET /reconciliation/imports/:id/plan/changes`, `/plan/reviews` and `/plan/missing`. Summaries gain `purgedAt`.
- Uploaded-file retention no longer takes a statement's file; it goes with the statement on the statement's own period. A deleted statement is purged on the same period.

### Upgrade

1. Back up the database (`pnpm db:backup <folder>`).
2. Run `pnpm db:deploy`. Migration `20261223170000_statement_retention` only adds the nullable column `reconciliation_imports.purged_at`.
3. Rebuild and restart the API, the worker and the admin app. No new settings or dependencies.
4. Rollback: deploy 0.27.1 again; it ignores the new column. Statements purged meanwhile stay purged (their files are gone), but 0.27.1 would still let a person open their mapping. **Once any Business rules version is saved with 0.28.0, 0.27.1 cannot start using it**: that version holds `retention.statementMonths`, which 0.27.1 refuses when it loads the policy in force, so every request that reads the rules fails. Before starting 0.27.1, either restore the backup from step 1, or save (while still on 0.28.0) no Business rules version at all. Any program reading `plan` from `GET /reconciliation/imports/:id` must read the order lists from the new endpoints from 0.28.0 on.

## [0.27.1] - 2026-12-23

### Fixed

- Commission statements: after a row was matched by hand or the statement was applied, the page kept a stale copy of the column form, so "Columns" showed twice and the form stayed visible on an applied statement until the page was reloaded.
- Commission statements: the order search in "Match row" also shows each order's status and sale date, so orders of customers with the same name can be told apart.

### Upgrade

- No migration. Rebuild and restart the admin app (`./run.sh`).

## [0.27.0] - 2026-12-23

### Added

- Commission statements (spec §8, ADR 0015), at Commission > Statements. Upload the provider's monthly statement (an Excel workbook's first sheet, or CSV; up to 10 MB and 5,000 rows) for a month, a sender such as Inspire, and a provider (Rogers unless named). The same file for the same sender, provider and month is refused while the earlier upload exists:
  - **Columns:** choose which column holds the account number, order number, name, phone, product, amount and memo, and the row with the column names (found by itself when a title sits above the table). The choice is remembered for the sender's next file.
  - **Matching:** each row is matched, among the provider's orders, on the account number (also when Excel dropped its leading 0), then the order number, then the phone. When several orders fit, the one installed in the month wins; otherwise the row is left unmatched. Rows show green (account or order number), amber (phone or by hand), red (no order) or grey (no amount), and any row can be matched by hand.
  - **Plan:** per order, a positive total marks commission paid and a negative one clawed back (only an order already paid). Only a step the commission state machine allows directly is taken, so an order that is missing or disputed is listed for review rather than walked through other statuses. A $0 total reads the memo against two keyword lists in Business rules; a cancelled order, a $0 line with no known word, a payment for an order not installed and a clawback of an order never paid are listed for review and not changed. The provider's orders installed in the month that no row of any statement for the month names (with or without an amount) are listed as missing, and those still expected become missing. A payment that differs from the expected dealer commission by more than the tolerance is flagged.
  - **Apply:** one step, in one transaction, through the normal commission events (from the import, with the amount, the month as pay period and `reconciliation:<id>` as reference), then the reconciliation rules R1-R8 run on the changed orders. A manual match after the preview moves the statement's version, so an apply confirmed before it is refused. Applying again changes nothing.
  - **Missing Sales report:** an Excel workbook with the missing sales, the $0 lines and the orders to review (needs `reports.export`; audited).
- `api`: `/reconciliation/imports` (upload, list, get, `PUT .../mapping`, rows, `PATCH .../rows/:rowId`, `POST .../apply`, `GET .../missing.xlsx`); errors `statement_applied` and `statement_not_mapped`. Permission `commission.reconcile`, granted to Super Admin.
- Business rules: "Commission statements", with the cancelled and clawback memo words (at least 3 letters each) and the amount tolerance (default $5.00). Business rules saved earlier read these defaults.
- Database: tables `reconciliation_mappings`, `reconciliation_imports` and `reconciliation_rows`, with CHECKs and no-delete triggers.

### Changed

- Purging a customer also blanks the cells of commission statement rows matched to their orders.
- Excel downloads can hold several sheets and dollar amounts.

### Upgrade

1. Back up the database (`pnpm db:backup <folder>`).
2. Run `pnpm db:deploy`. Migration `20261223150000_statement_reconciliation` only adds tables and the Super Admin's new permission.
3. Rebuild and restart the API, the worker and the admin app. No new settings or dependencies.
4. Rollback: deploy 0.26.0 again; it never reads the new tables. Statement imports applied meanwhile stay as commission events on the orders. 0.26.0 refuses a Business rules version that has the new "Commission statements" section, so once one is saved with 0.27.0, rolling back also needs a new Business rules version saved without it (or the backup from step 1).

## [0.26.0] - 2026-12-23

### Added

- The phone app (ADR 0014) at `/m`, which can be added to a phone's home screen. It has four tabs:
  - **Today:** the week's installs, day by day, with past-due orders first (today and tomorrow for a login that sees every order; at most 100 shown, with a link to the full Installs page).
  - **Orders:** the user's orders with search, each opening a short order page with the facts and a note field. With `customers.unmask`, "Show contact details" reads the full phone and email (audited, kept only on that page), then offers Call and Email buttons.
  - **New:** the CRM's order form.
  - **Pay:** six months of earnings, clawbacks, adjustments, payments and what is still owed (or how much was overpaid).

  It uses the same account and permissions as the CRM, and the tabs follow them (Pay needs a login that belongs to an agent). A phone icon in the CRM's side menu opens it; the Today screen links back to the full CRM and signs out.
- `admin`: web app manifest, app icons drawn from the product's mark, and a service worker (`/sw.js`, scope `/m`) that shows a "No connection" page when the network fails. It stores nothing else, so no customer data is kept on the phone.

### Changed

- Sign-in takes `?to=phone` and then returns to the phone app; an expired session inside the app sends there too.
- The mark that hides a contact detail (`•`) is shared from `@crm/domain`, so the API and the app agree on what is masked.
- The content security policy allows the app's own service worker and manifest.

### Upgrade

1. No migration and no new settings.
2. Rebuild and restart the admin app (`./run.sh`, or `pnpm build` then restart).
3. Phones offer to install the app only over HTTPS; see DEPLOYMENT.md, "The phone app".
4. Rollback: deploy 0.25.0 again. A phone that installed the app keeps its icon, which then opens a missing page until removed.

## [0.25.0] - 2026-12-23

### Removed

- Database: the `agent_rates` table, with its indexes, foreign keys, CHECKs and delete trigger. Rate cards (`rate_card_entries`) replaced it in 0.13.0 and nothing has read it since (ADR 0008). The migration refuses to run while the table holds a row, so no rate can be lost. The agent pay ledger (`agent_ledger`) stays: payments and adjustments are still recorded in it, and pay posted before the commission engine is read from it.

### Upgrade

1. Back up the database (`pnpm db:backup <folder>`).
2. Run `pnpm db:deploy`. Migration `20261223120000_drop_agent_rates` checks that `agent_rates` is empty, then drops it. If it stops with "agent_rates still holds rows", nothing was dropped: report it before going on. On MySQL, a stop leaves the procedure `refuse_agent_rates_rows` behind; the next run removes it.
3. Rebuild and restart the API, the worker and the admin app. No new settings or dependencies.
4. Rollback: deploy 0.24.0 again; it never reads `agent_rates`. To get the empty table back, restore the backup taken in step 1.

## [0.24.0] - 2026-12-23

### Added

- Threaded order notes. Each note on an order page has a Reply button; replies appear under the note, oldest first. Replies are one level deep and stay on their order. `api`: `POST /orders/:id/notes` takes `parentId`; timeline items carry `parentId`. Database: `notes.parent_id` (foreign key to `notes`, indexed, never the note itself).
- Excel export of orders: `GET /reports/orders.xlsx` takes the same filters and columns as the CSV download and writes one sheet, "Orders", with a frozen header and filters. Sale and install dates are date cells and "Open exceptions" is a number; text such as "=HYPERLINK(...)" stays text. The download dialog on the Orders page (now "Download") offers CSV or Excel. Each download is audited with its format.
- Inline changes on the Orders list: the install date changes in its cell (Enter or leaving the field saves, Escape cancels; a change made meanwhile by someone else is refused and the list reloads), the status cell opens the status change, and a note button next to the account number adds a note without leaving the list. Each is offered only with the permission the API asks for.
- Email for a new agent application (`applicant_created`), to users who manage applications (`applicants.manage`) and have not switched it off. It holds no applicant details, only a link. Business rules can set its default like the other emails.
- Imports take a phone number and email address from the notes when their own column is blank, as older monthly exports kept them there (spec §14.1). A note holding several numbers or addresses uses none of them. Each case shows as a warning (`PHONE_FROM_NOTE`, `EMAIL_FROM_NOTE`, `PHONE_IN_NOTE`, `EMAIL_IN_NOTE`), so the row is checked; the note stays as written. Account numbers, 9-digit BANs and 13-digit order numbers are never read as phone numbers.

### Changed

- The dialogs that record money or end a period are checked in the browser with the same rules before they are sent, and the server's answer is shown on the field it concerns: add a multiplier, close or reopen a month, mark and unmark a payout, record a payment (one or several agents), add an adjustment, set a rate, set a product's rate mode, and both purge dialogs.
- Purges lock the records they take before checking them again, and changing or adding to an order of a customer takes a share lock on that customer, so a purge and an order change at the same moment can no longer interleave. A purge raises the version of each order whose search text it clears, so an order form opened before the purge is refused instead of writing the name back. A purge writes its audit entries in one statement per batch, and the order search text in one statement per distinct value.
- Business rules saved before a kind of email existed read that kind as its default.
- The note field of a reply and of the Orders list's note dialog has the keyboard focus when it opens.
- The payment and adjustment dialogs start fresh each time they open, so a list refresh while one is open no longer clears what was typed.
- `api`: new dependency `exceljs` 4.4.0, with its `unzipper` and `uuid` dependencies raised to releases without known advisories (`pnpm-workspace.yaml` overrides).

### Upgrade

1. Back up the database (`pnpm db:backup <folder>`).
2. Run `pnpm db:deploy`. Migration `20261223090000_threaded_notes` adds the nullable `notes.parent_id` with its index, foreign key and CHECK, and adds `applicant_created` to the email kinds; no data is rewritten and the locks are brief.
3. Run `pnpm install` (new dependency), then rebuild and restart the API, the worker and the admin app. No new environment settings.
4. Rollback: deploy 0.23.1 again. It ignores `notes.parent_id` (replies then show as ordinary notes) and the new email kind.

## [0.23.1] - 2026-12-22

### Fixed

- The worker failed on every pass with "invalid input syntax for type uuid" while linking import rows committed before 0.23.0 to their orders (PostgreSQL). Its first pass compared row ids with an empty string; it now starts without a lower bound. Order status, order type and import row backfills that share that step run again.

### Upgrade

- No migration. Rebuild and restart the API and the worker.

## [0.23.0] - 2026-12-22

### Added

- Personal data retention (spec G14, ADR 0013). A new Data retention page (Administration) lists, kind by kind, the records whose personal data is past its period: customers 7 years after their last order ended (every order cancelled or disconnected, commission paid, void or clawed back), leads never converted 2 years after their last change, agent applications not accepted 1 year after their last change, uploaded files 2 years after upload (and unconfirmed uploads once their review period is over), and imported order rows 7 years after the import. Each kind can be reviewed record by record and purged after typing the number of records; nothing is purged if that number changed meanwhile.
- A purge anonymizes: names, contact details, addresses, messages, notes, raw import rows, extracted text and stored files are removed, and the row stays with `purged_at` set. Orders, amounts, commission lines, events and the audit log never change. Purging a customer also purges the leads converted into its orders, its orders' notes, every import row that created, updated or matched its orders (from any import), the details of its settled exceptions, and its files. A customer with an exception still open (such as R2, paid after a cancel) is never due, and an uploaded file of an order still running or owed commission is kept past its period. Each purged record is audited as `retention.purged` with the kind and policy version, never the removed data. A purge cannot be undone except by restoring a backup.
- Purge on request: "Purge personal data" on a customer, lead or agent application page, for a privacy request, with a reason and the record's name typed back. Refused (`purge_blocked`) while any order of the customer is still running, its commission is not settled, or an exception on its orders is open. Audited as `retention.requested` with the reason. It works whether or not the scheduled purge is on.
- Business rules: `retention` with `enabled` (off), `customerMonths` (84), `leadMonths` (24), `applicantMonths` (12), `agreementMonths` (24), `importMonths` (84) and `lookupLogDays` (30, at least 7); panel "Personal data retention". Versions saved before this one read as these defaults.
- The worker removes order status lookup log rows older than `lookupLogDays` once a day, and retries removing stored files whose purge succeeded but whose deletion from storage failed.
- Permission `retention.purge`, given to the Super Admin role only.
- `api`: `GET /retention`, `GET /retention/due`, `POST /retention/purge`, `POST /retention/requests`. Customers, leads and applications carry `purgedAt`. New error codes `retention_disabled`, `purge_count_changed`, `purge_blocked`, `already_purged`.
- Database: column `purged_at` on `customers`, `leads`, `lead_notes`, `agent_applications`, `agent_application_notes`, `notes`, `stored_files`, `extraction_runs`, `imports` and `import_rows`. Column `import_rows.order_id`: the order a committed row created, updated or matched. Imports fill it on commit; the worker fills it for rows committed earlier, 500 rows a pass, from each row's saved result.

### Changed

- `lead_notes`, `agent_application_notes` and `extraction_runs` are no longer strictly append-only: they still refuse deletes, and refuse every update except the purge itself, once, which must empty the personal columns and leave every other column as it was. `status_lookups` still refuses updates and now allows deleting rows older than 7 days. A purged lead may have a blank phone; every other lead still needs a valid one.
- Editing a purged customer, lead or application, converting a purged lead, creating an order for a purged customer, adding an address or a note to its orders, or adding a note to a purged lead or application, answers `409 already_purged`. A purged file cannot be downloaded (`404`).
- `pnpm db:backup`: the copy of uploaded files now follows removals. A file the purge removed moves to `<folder>/files-removed/<date>` and is deleted after `BACKUP_KEEP_DAYS`, together with the dumps that still list it. If the storage folder holds fewer than half the files of the copy (a wrong `FILE_STORAGE_DIR` or an unmounted disk), nothing is moved and the backup reports it.

### Upgrade

1. Back up the database (`pnpm db:backup <folder>`).
2. Run `pnpm db:deploy`. Migration `20261222114238_retention` adds the `purged_at` columns and `import_rows.order_id` (nullable, no rewrite, with its foreign key and index), six indexes in all, replaces the triggers named above, re-creates the lead phone CHECK (it reads the `leads` table once) and grants `retention.purge` to the Super Admin role.
3. Restart the API, the worker and the admin app. No new environment settings. The worker then fills `import_rows.order_id` for earlier imports within minutes; wait for that before purging on request.
4. The scheduled purge stays off. Review the periods under Business rules, "Personal data retention", with the business before switching it on; CLAUDE.md lists retention as unconfirmed.
5. Rollback: deploy 0.22.1 again. It ignores the new columns and the permission. Its code never updates the history tables, so the relaxed triggers do not matter to it; records already purged stay purged.

## [0.22.1] - 2026-12-22

### Fixed

- API tokens: an administrator deactivating a user, or resetting the user's sign-in, only paused the user's tokens, which worked again once the account was restored; tokens made by an intruder would have come back with it. Both now revoke every live token of the user in the same step, audited as `api_token.revoked` with the reason. A user changing their own password keeps their tokens.
- API tokens: a token now pauses while its owner lacks `api_tokens.manage`, so someone who can no longer see or revoke their tokens cannot keep using them.
- API tokens could search customers (`phone`) and leads (`q` with digits or `@`) by phone number or email, testing numbers one by one without the audit a reveal writes. Tokens now search by name only.
- The two contact-detail reveals are the only POST endpoints open to tokens, now listed by path rather than by their permission, so a later POST with the same permission stays closed. A test checks this over every endpoint.
- Revoking a revoked token with an older version answered `409`; it now changes nothing, as documented.
- Admin, API tokens page: closing the new-token window before copying the token asks first, since it cannot be shown again; the token is also cleared from the page's memory on close. The owner and state filters are kept in the address, so a filtered list can be shared.

### Upgrade

1. Restart the API and the admin app. No migration, no new settings.
2. Tokens of users already deactivated or reset before this release are not revoked by the upgrade; they stay paused while the user is inactive or must change a password. Revoke them on the API tokens page (Everyone's tokens) if such a user is restored.

## [0.22.0] - 2026-12-22

### Added

- API tokens (spec Phase 3, ADR 0012). Another system can read from the CRM with a token sent as `Authorization: Bearer <token>`. A new API tokens page (Administration) lists your tokens and creates them: a name, the areas the token may read (orders, customers, leads, commission, reports, contact details) and when it ends (30 days, 90 days or 1 year; every token ends). The token is shown once, with a copy button; the CRM keeps only its SHA-256 and a hint such as `crm_…a1b2`. Revoking asks first and stops the token at once.
- What a token may do: it only reads (GET), and only what its areas grant, never more than its owner may do at the time of each request. Contact details stay masked; with the contact details area, a token may reveal one customer's or lead's phone and email at a time, each reveal audited. It cannot write, see the session, or make another token. An administrator deactivating its owner or resetting the owner's sign-in revokes it (see 0.22.1).
- Audit: `api_token.created`, `api_token.revoked`; every audit entry written during a token's request names the token (`apiTokenId`). Each token shows when it was last used.
- Permission `api_tokens.manage`, given to the Super Admin role only. A user with `users.manage` as well sees and revokes everyone's tokens.
- `api`: `GET /api-tokens`, `POST /api-tokens`, `POST /api-tokens/:id/revoke` (with `If-Match`). Every other endpoint accepts a token as described above; a bad token answers `401 not_signed_in`, a call outside its reach `403 forbidden`.
- Database: table `api_tokens` (rows are never deleted).
- API reference: the Applicants section, missing from the index in 0.21.0, now has its title and description.

### Upgrade

1. Back up the database (`pnpm db:backup <folder>`).
2. Run `pnpm db:deploy`. Migration `20261222112123_api_tokens` adds one table and grants `api_tokens.manage` to the Super Admin role; no existing table is locked.
3. Restart the API, the worker and the admin app. No new environment settings. Nginx passes the `Authorization` header unchanged by default; check any other proxy does too.
4. Rollback: deploy 0.21.0 again. It ignores the table and the permission, and tokens stop working because it does not read the header.

## [0.21.0] - 2026-12-22

### Added

- Order status page on the website (spec Phase 3), at `/order-status`, off until switched on under Website, Settings. A customer enters the account number from their bill and the postal code of the service address, and sees each order's stage in plain words (Order received, Installation booked, Installed, Cancelled, Service ended) and, once booked, the install date. Nothing else is shown: no name, address, products or money. Drafts never show. Both values must match one order; any mismatch reads "not found". Guessing is limited per IP (10 a minute) and by failed tries: past 5 for one account number (from any address) or 20 from one address (an IPv6 address counts by its /64) within 60 minutes, lookups are refused until the window has passed. These limits, and the most orders one answer shows (5), are Business rules (`statusLookup`, panel "Order status page"). Each try is written before it is counted, so tries sent at the same moment cannot all slip under the limit; refused tries count too. Someone typing a customer's number with wrong postal codes locks that number for the real customer as well, until the window passes. Every lookup is logged with keyed hashes of the account number and the address, never the values themselves. The per-address limit needs `TRUST_PROXY=true` behind a reverse proxy on the same machine; otherwise all visitors share one address.
- Agent recruitment (spec Phase 3). A "Become an agent" page at `/become-an-agent`, off until switched on, with an application form (name, phone, email, city, experience, message, consent) protected like the lead form. A new Applicants inbox in the admin lists applications with search, status (new, reviewing, interview, accepted, declined), open or closed, and assignee. An application has notes (the latest 200 shown), an assignee, and, once accepted, a link to the agent created for it on the Agents and sources page; one agent belongs to one application, enforced by the database. Any status may follow any other; leaving "accepted" unlinks the agent. Applications are never deleted; every change is audited.
- Website settings: "Order status page" and "Become an agent", each with an on/off switch and its text. The footer links to each page while it is on; the sitemap lists the agent page.
- Business rules: `statusLookup` with `failuresPerAccount`, `failuresPerClient`, `windowMinutes` and `maxOrders`. Versions saved before this one read as 5, 20, 60 and 5.
- Permissions `applicants.view` (Super Admin, Admin, Auditor) and `applicants.manage` (Super Admin, Admin).
- `api`: `POST /public/order-status`, `POST /public/agent-applications`, `GET /applicants`, `GET /applicants/assignees`, `GET /applicants/:id`, `PATCH /applicants/:id` (with `If-Match`), `POST /applicants/:id/notes`.
- Database: tables `agent_applications`, `agent_application_notes` and `status_lookups`.

### Changed

- CMS pages can no longer use the slugs `order-status`, `become-an-agent`, `api`, `sitemap` or `robots`: the website serves those paths itself, so such a page would never show.

### Fixed

- Website lead form: sending again within 3 seconds of a refused send (such as fixing a phone number the server did not accept) was taken for a bot, answered as if it had worked, and the lead was dropped. The form fetched a new form token after each refused send, and a token younger than `LEAD_MIN_FILL_SECONDS` counts as a bot. The form now keeps its first token, which stays valid for 24 hours. The order status and agent application forms work the same way.

### Not built yet

- No email for a new application; check the Applicants inbox.
- The `status_lookups` log grows by one row per lookup; removing old rows comes with the PII retention work.

### Upgrade

1. Back up the database (`pnpm db:backup <folder>`).
2. Run `pnpm db:deploy`. Migration `20261222104938_public_services` adds three new tables, their triggers, and the two permissions; existing tables are not locked.
3. Restart the API, the worker, the admin app and the website. No new environment settings.
4. Both pages stay off until switched on under Website, Settings.
5. Check that no website page uses a reserved slug: `SELECT slug FROM cms_pages WHERE slug IN ('order-status','become-an-agent','api','sitemap','robots') AND deleted_at IS NULL;` should return nothing. Rename any page it returns in the admin before saving it again; until then the website's own route hides it.
6. Rollback: deploy 0.20.0 again. It ignores the new tables and settings, which can stay.

## [0.20.0] - 2026-12-22

### Added

- Monthly exports, such as one Notion database per month (spec §14). When uploading a CSV, give the month the file belongs to. A row with a blank sale date then gets the first day of that month, and the file needs no sale date column; the row shows "The sale date is blank, so the first day of the file's month is used." A written sale date is always kept, and one that cannot be read still skips the row. Rule R5 (not installed 21 days after the sale) counts such a row from the 1st. The month can be set or removed on the "Name the columns" step and shows in the imports list.
- Dry-run report on every import (spec §14.1 step 4): rows per sale month and status as written, rows per sale month and the commission status their pay status maps to, rows sharing an account or order number with another row of the file, rows matching an order already in the CRM, and the agents, sources, statuses, pay statuses and products the CRM does not know (up to 100, with their row counts). Nothing is saved before "Save as orders".
- Count check after saving (spec AT-22): the same report sets what was saved beside the file per month and status, and says whether every count matches. It counts each order as the import left it, so later changes, such as the nightly move to missing, do not break the check. A blank or unknown pay status counts as "not due", as it is saved. A difference is marked; skipped rows, and rows that matched an order already further along, explain most of them.
- Placeholder agents (spec §14.1 step 3). For an agent name the CRM does not know, a user with `reference.manage` and `imports.upload` can tick it in the report and confirm "Add as inactive agents". Each becomes an inactive agent with a code made from the name (letters and digits, other characters as underscores); the name as written is kept as its folder alias when it differs. A placeholder stands for a person nobody has confirmed, so it earns no agent payout until someone changes that on the Team page. Only names the report lists can be added, each is audited (`agent.placeholder_created`), and the rows are checked again. Names that would share one code, or that an agent or alias added since the check already covers, are refused; add those as aliases on the Team page. Inactive agents cannot be chosen for new orders. Undoing the import keeps them.
- `api`: `GET /imports/:id/report`, `POST /imports/:id/placeholder-agents`. `POST /imports` takes `?saleMonth=YYYY-MM`; `PUT /imports/:id/mapping` takes `saleMonth` (null removes it). Imports carry `saleMonth`.
- Database: column `imports.sale_month` (always the first day of a month).

### Not built yet

- Taking a phone number or email address out of the notes (spec §14.1 step 3). The notes are kept as written; contact details still come only from their own columns.

### Upgrade

1. Back up the database (`pnpm db:backup <folder>`).
2. Run `pnpm db:deploy`. Migration `20261222102710_notion_import` adds one nullable column and a CHECK to `imports`; the table is small, so the lock is brief.
3. Restart the API, the worker and the admin app. No new settings.
4. Imports checked before this version have no report until their columns are saved again; their counts are unchanged.
5. Rollback: deploy 0.19.0 again. It ignores the new column, which can stay.

## [0.19.0] - 2026-12-22

### Added

- Ad spend (spec §10.2, Phase 2). A new Ad spend page records what each lead source cost per month: one amount per source and month, changed or removed with every change audited. The page shows what each sale and each install cost, by source and by month, for a range of up to 36 months, with totals. A month's spend is divided by the orders sold that month from the source (drafts left out) and by the orders from the source installed that month. Spend belongs to the whole company, so the report needs a user who sees every order. With no spend entered, a cost shows as "No spend" rather than $0.00. Export as CSV (needs `reports.export`; each download is audited).
- Import ad spend from a CSV file with a month, a source and an amount column, in any order and under common names ("Reporting month", "Channel", "Amount spent"). Months may read 2026-11, Nov 2026 or 11/2026; sources match on code or name; amounts are dollars. The file is previewed row by row first (new, changes, no change, or the problem), and applied in one transaction only when every row reads. Applying the same file again changes nothing; if an amount changed after the preview, applying is refused so nothing is overwritten.
- Suggested bonus multipliers (spec §7.4). Business rules, Commission lines, has a list of suggestions: from a team install count, a multiplier, for one source or every source. When the month's install count reaches one, the Multipliers panel of the Commission month page shows a banner; "Review and apply" names every agent it applies to, and confirming adds one audited multiplier per agent. Per source only the highest count reached is suggested, using the rules in force for that month. An agent is never offered a multiplier that would lower their pay, such as a source multiplier below their every-source one. Nothing is applied without the confirmation; each multiplier's audit entry records the rule and the policy version. Confirming twice makes nothing more. A closed month suggests nothing.
- Permissions `ad_spend.view` (Super Admin, Admin, Finance, Auditor) and `ad_spend.manage` (Super Admin, Admin, Finance).
- `api`: `GET`, `POST /ad-spend`, `PATCH /ad-spend/:id` (with `If-Match`), `POST /ad-spend/import`, `GET /reports/ad-performance`, `GET /reports/ad-performance.csv`, `GET`, `POST /commission/months/:month/multiplier-suggestions`. New error code `suggestion_changed`.
- Database: table `ad_spend` (rows are never deleted).

### Changed

- CSV exports (agent pay statement, agent commission report, ad performance) format amounts from whole cents without floating-point division.

### Upgrade

1. Back up the database (`pnpm db:backup <folder>`).
2. Run `pnpm db:deploy`. Migration `20261222095029_ad_spend` adds a table and grants the two new permissions to the existing roles; it locks nothing in use.
3. Restart the API, the worker and the admin app. No new settings.
4. Rollback: deploy 0.18.0 again. It ignores the new table and permissions, which can stay.

## [0.18.0] - 2026-12-22

### Added

- Email notifications (spec §9, ADR 0011), sent by the worker through the outbox, so a failed send is retried and never lost:
  - **Installs tomorrow**: one email a day to each user with open installs tomorrow in their own scope, with the count per product and a link to the install board. It goes out once a day after the hour set in Business rules (default 17:00, business time zone).
  - **Status changed**: when someone else moves one of your orders to another status. Offered to agents and employees, not to users who see every order.
  - **Payout paid**: to the agent's login when their payout for a month is marked paid, with the amount.
  - **Lead assigned**: to the user a lead is assigned to, unless they assigned it themselves.
  - **New lead from the website**: to users who manage users, when no new-lead email list is set in Website settings.
- Emails carry no customer name, phone, email or address; they link back to the CRM. Each recipient gets their own copy, so nobody sees another user's address.
- Bulk changes send no status emails, so one action never sends one email per order.
- Your account, Email notifications: each user switches each email on or off. The list shows only the emails the user can receive, and says when no mail server is set. `api`: `GET` and `PUT /auth/notifications`. Changes are audited.
- Business rules, Leads and emails: the duplicate lead window, the install digest hour, and which emails are on for users who have not chosen (all on to start).
- Database: table `notification_preferences` (rows are never deleted).

### Changed

- With no new-lead email list in Website settings, the new-lead email still goes to users who manage users, but now skips those who switched it off. With a list set, the list is used as before.

### Not built yet

- Inspire commission reconciliation (spec §8) waits for a sample commission file. The decisions taken and the questions the sample must answer are in `docs/IMPLEMENTATION_PLAN.md` §6, question 4.

### Upgrade

1. Back up the database (`pnpm db:backup <folder>`).
2. Run `pnpm db:deploy`. Migration `20261222091110_notifications` only adds a table, an enum (PostgreSQL) and triggers; it locks nothing in use.
3. Restart the API and the worker. No new settings.
4. Rollback: deploy 0.17.1 again. The new table is unused by it and can stay.

## [0.17.1] - 2026-12-22

### Fixed

- API reference (`docs/api`): optional text fields, such as the website settings' `brandName`, `phone` and `hours`, were listed as "any or null", with a number in the examples. They now read "string or null", with their length limits. The generator (`api/scripts/generate-docs.ts`) documents a field that tidies its value (trims it, turns an empty string into null) by its type before tidying.
- API reference: fields that take one of several shapes are documented in full. `change` in `POST /orders/bulk` and `card` in the rate card endpoints list the discriminator (`kind`) with its values, then each shape's fields marked with the value they belong to. `assignee` in `GET /leads` reads "UUID or choice". A field that really holds any JSON, such as an audit entry's `diff`, reads "JSON value".
- Website: with no brand name set, the header and footer no longer repeat the dealer line. The form's confirmation heading reads "Request sent" instead of repeating "Thank you." The province list shows "Northwest Territories".

### Added

- `docs/WEBSITE.md`: the public website's architecture, routes, blocks, lead form, public and CRM endpoints, caching, security, settings, deployment and troubleshooting.

## [0.17.0] - 2026-12-22

### Added

- The public website (spec §4, ADR 0010), a new app in `website/` on port 3001. Every page is built from blocks edited in the CRM, and every price comes from Pricing plans, so the website changes without code. The lead form starts with the visitor's address, as on the dealer's current site, then asks for the name, phone, email, service and consent, and sends the lead straight to the CRM. It shows the "Rogers Authorized Dealer" line as text, with no provider logo. Brand colours, name, contact details and footer come from Website settings. Search engines get a title, description, share image and canonical address per page, `sitemap.xml`, `robots.txt` and LocalBusiness data on the front page. Pages are rendered on request from CRM reads cached for up to a minute, so a build never needs the CRM running.
- Website pages (CMS). A page has an address, a title, a menu label and order, search-engine fields, and up to 40 blocks: hero (with the address form), plans, services, reasons, steps, questions, testimonials, text, lead form and call to action. Pages start unpublished. Every save keeps a revision, which can be opened and saved again to go back. Starter pages for Home, Internet, TV, Bundles, Business internet, 5G Home Internet, Mobile, About, Contact, FAQ, Privacy and Terms can be added in one step. `api`: `GET`, `POST /cms-pages`, `GET`, `PUT /cms-pages/:id` (with `If-Match`), `GET /cms-pages/:id/revisions`, `GET /cms-pages/:id/revisions/:version`, `POST /cms-pages/starter`, and the public `GET /public/pages/:slug`. `GET /public/site` also lists the published pages. `admin`: Website pages, with a block editor. Needs `cms.manage`.
- Website settings: the name the website shows, a tagline, and the provinces the dealer serves; the lead form offers only those provinces.
- The website refreshes at once after a page, plan or setting is saved: the worker posts to `WEBSITE_REVALIDATE_URL` with `WEBSITE_REVALIDATE_SECRET` through the outbox (topic `website.changed`). Without them, changes show within a minute.
- Settings `WEBSITE_PORT`, `WEBSITE_API_URL`, `WEBSITE_REVALIDATE_URL` and `WEBSITE_REVALIDATE_SECRET`; `infra/systemd/crm-website.service` and `infra/nginx/website.conf`, which passes only `/api/v1/public/` to the API. `./run.sh` also builds and starts the website.
- Database: tables `cms_pages` and the append-only `cms_page_revisions`.

### Safeguards

- A page save must state `published` and `navOrder`, so leaving them out never unpublishes a page or moves it in the menu. Titles are capped at 191 characters, which MySQL stores. The front page keeps the address `home`. A link may not start with `//`, which a browser reads as another website.
- `GET /cms-pages/:id/revisions` is paginated (`cursor`, `limit`). A page whose saved blocks include a kind this release no longer reads reports `droppedBlocks`; the editor warns before a save removes them.
- The page editor asks before removing a block, warns before leaving with unsaved changes, and offers to reload when someone else saved the page first. Opening an earlier version brings back its content and keeps the current address and published state.
- The lead form fetches a new form token when the page was left open for a day, sends the visitor back to the address step when the CRM refuses the address, and moves the cursor to the first field to fix.
- The API refuses to start with only one of `WEBSITE_REVALIDATE_URL` and `WEBSITE_REVALIDATE_SECRET`. The built website needs `WEBSITE_API_URL`.

### Upgrade

1. Back up, then run `pnpm db:deploy`. Migration `20261222065117_cms_pages` adds the two tables. It only adds, so the 0.16.1 code keeps working if you roll back.
2. Set `WEBSITE_ORIGIN`, `WEBSITE_API_URL`, `WEBSITE_REVALIDATE_URL` and `WEBSITE_REVALIDATE_SECRET` (see `docs/DEPLOYMENT.md`), install `crm-website.service` and the website's Nginx site, and restart the API, the worker and the website.
3. In the CRM: Website pages, Add starter pages; edit and publish each page.

## [0.16.1] - 2026-12-22

Fixes from the review of 0.16.0. No migration.

### Changed

- The lead form proves its fill time with a signed token instead of a time the browser reports. The website fetches `GET /public/form-token` when it shows the form and sends it back as `formToken` on `POST /public/leads`, which no longer takes `elapsedMs`. A token that is forged, younger than `LEAD_MIN_FILL_SECONDS` or older than a day is answered like a success and saved nowhere.
- The public endpoints send CORS headers to the addresses in `WEBSITE_ORIGIN`, so the website's form can post from the visitor's browser and the per-address limit and Turnstile see the visitor's own address. No other endpoint is shared across origins.
- The new-lead email holds no name or postal code: only the service, the duplicate flag and a link that opens the lead after sign-in. Its subject is "New lead in the CRM".
- A user who sees only their own leads saves a new lead assigned to themselves; assigning it to someone else is refused.
- A user who cannot see contact details searches leads by name only: a search with a digit or `@` is refused, because it would test a hidden phone number or email.
- Lead names and emails are limited to 191 characters, as the MySQL columns are; a longer one was refused by the database with a server error.

### Fixed

- Changing a pricing plan failed with a server error whenever a price was part of the change, and a change that named only some fields reset the others (promo, features, badge, product link, shown on the website). A PATCH now changes only the fields it names. The plan form can link the plan to an order product.
- The audit log no longer receives a lead's name or postal code when they change, nor the addresses that receive lead emails when the website settings are saved; it records only that they changed.
- Deleting an order made from a lead returns the lead to its default working status, unlinked, so it can be converted again. Before, the lead stayed converted to a deleted order.
- An outbox message whose worker stopped mid-send is marked failed after the fifth attempt instead of being tried again every five minutes, and a slow send can no longer be recorded twice. Mail server errors are stored without email addresses.
- Saved website settings that no longer parse are refused on the admin page, instead of showing the defaults that the next save would write over the real values. The public site and the mailer still fall back to the defaults.
- `admin`: New order from a lead that cannot be read (deleted, out of scope, or a failed request) shows the error with Try again, instead of "Reading the lead" forever.
- `admin`: the Leads list no longer shows a second, page-only search box next to the server search.
- `docs`: `WEBSITE_ORIGIN` is described as what it is, a browser rule. It does not stop scripts, which send no origin: the honeypot, the signed fill time, the per-address limit and Turnstile do that.

## [0.16.0] - 2026-12-22

### Added

- Leads inbox (spec §9, ADR 0010). Leads arrive from the website form or are entered by hand, with name, phone (saved as E.164), email, address, postal code (A1A 1A1), the service asked about and a message. Website leads keep the page, referrer, UTM values and the consent text the person agreed to, with the time. Counters for New, follow-ups due today and overdue; filters by status, stage, assignee, service, creation date, follow-up and possible duplicates; search by name, phone or email. Each lead has a status, an assignee, a follow-up date and notes that are never changed or removed. Contact details are masked until "Show in full", which is audited. `api`: `GET /leads`, `GET /leads/counts`, `GET /leads/assignees`, `GET /leads/:id`, `POST /leads`, `PATCH /leads/:id` (with `If-Match`), `POST /leads/:id/reveal`, `POST /leads/:id/notes`. `admin`: a Leads page and a lead page.
- Lead statuses are configurable: New, Contacted, Follow up, Converted, Not qualified and Not interested to start, each on a fixed stage. `api`: `GET`, `POST /lead-statuses` and `PATCH /lead-statuses/:id`. `admin`: Lead statuses page.
- Converting a lead: "Convert to order" opens the New order form filled from the lead (name, address, postal code, and the contact details when the user may see them; the Website source for website leads). Creating the order converts the lead in the same transaction and links both ways (`leadId` on `POST /orders` and on order details). A lead converts once, and a converted lead keeps its status.
- Duplicate leads: a lead whose phone or email matches a lead from the last 30 days is kept and flagged, with a link to the first one. The window is the business rule `leads.duplicateWindowDays`; 0 turns it off.
- Pricing plans, the one place for website prices (spec §4.2): category, name, label, monthly and promo price, promo end date, features, badge, order, and a date after which the plan is hidden. Plans are turned off, never deleted. `api`: `GET`, `POST /pricing-plans` and `PATCH /pricing-plans/:id`. `admin`: Pricing plans page.
- Website settings, saved as versions (spec §4.3, §4.4): the "Rogers Authorized Dealer" line, business details, logo, colours, social links, footer and disclaimer, and the lead form (email required or not, services, consent text, success message, who gets new-lead emails, Turnstile site key). `api`: `GET` and `PUT /site-settings` (with `If-Match`). `admin`: Website settings page.
- Public endpoints for the website: `GET /public/site` (settings and the plans to show) and `POST /public/leads`, with a honeypot, a minimum fill time, five requests a minute per address, and Cloudflare Turnstile when it is set up. Only the addresses in `WEBSITE_ORIGIN` may call them from a browser, and nothing else.
- New-lead email, sent by the worker through the outbox after the lead is saved. Without a mail server it is skipped; a message that fails five times is kept as failed. `api`: `GET /outbox` and `POST /outbox/:id/retry`. `admin`: an Email delivery panel on Website settings for users who manage users.
- Permissions `leads.view` and `leads.manage` (Super Admin, Admin, Employee) and `cms.manage` (Super Admin). A user's own setting "Work the leads inbox" can take the leads permissions away.
- Settings `WEBSITE_ORIGIN`, `LEAD_MIN_FILL_SECONDS`, `TURNSTILE_SECRET`, `TURNSTILE_VERIFY_URL` and `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`.
- Database: tables `lead_statuses`, `leads`, the append-only `lead_notes` and `site_settings_versions`, and `pricing_plans`; columns `outbox.status`, `next_attempt_at` and `last_error`, and `user_access.can_view_leads`; the lead source `WEBSITE`.

### Upgrade

1. Back up, then run `pnpm db:deploy`. Migration `20261222061751_website_leads` adds tables and columns, seeds the six lead statuses and the `WEBSITE` source, and grants the new permissions. It only adds, so the 0.15.0 code keeps working if you roll back.
2. Optional: set the SMTP settings to email new leads, and `WEBSITE_ORIGIN` once the website runs (see `docs/DEPLOYMENT.md`). Then restart the API and the worker.
3. Under Website settings, check the business details and the lead form, and save once.

## [0.15.0] - 2026-12-21

### Added

- Agreement uploads (spec §6, ADR 0009). Upload the signed agreement PDFs of a day's sales in one batch, with the agent, source and sale date they share. The worker reads each PDF and fills in the customer, address, account number, sale date and service lines. A reviewer checks the result next to the PDF, and confirming creates the order, attaches the PDF and closes the item in one step. Uncertain values and values taken from the file name are marked. A service line maps to a product only through a remembered mapping, which the reviewer can save. An account or order number that is already on an order, and an exact copy of an earlier upload, are flagged. Items can be skipped with a reason and read again. `api`: `POST /agreement-batches`, `POST /agreement-batches/:id/files`, `GET /agreement-items`, `GET /agreement-items/counts`, `GET /agreement-items/:id`, `POST /agreement-items/:id/confirm` (with `If-Match` and `Idempotency-Key`), `/skip` and `/retry`. `admin`: an Agreements page with the upload dialog and the review queue, and a review screen.
- The provider's critical information summary is read from its text layer, including copies that a portal wrapped in a web page: term and month-to-month services, their promotions and equipment, with descriptions that wrap onto several lines. When the lines do not add up to the minimum monthly charges, the agreement goes to review. Free inclusions priced $0.00 are not offered as products. Checked against 12 real agreements, which all read in full and add up. Scanned PDFs are read with OCR (OCRmyPDF and Tesseract): the portal's (OASYS) order confirmation gives the order number, checked in two places on the page, the order type, sale date, portal login and monthly fees; the customer's name and phone come from the file name and are marked for checking. Checked against 5 real confirmations. Without OCRmyPDF, scans go to review with a note.
- Stored files and `GET /files/:id`: an attached agreement opens from its order. Needs the new permission `files.download`, given to every role that creates orders or can see contact details. An upload shows contact details unmasked, so roles without `customers.unmask` (Data Entry) see and open only the agreements they uploaded. Every download is audited. Order details list attached files (`files`).
- Deleting and restoring orders. Only a draft or cancelled order with no commission owed can be deleted, so deleting never moves money; its open exceptions are resolved, and restoring runs the rules again. Needs the new permission `orders.delete`, given to Super Admin only (spec G17). `api`: `POST /orders/:id/delete` (with `If-Match`), `POST /orders/:id/restore`, `GET /orders/deleted`. `admin`: Delete on the order page, with a dialog that names the order, and a Deleted orders page. Restoring applies rule R7 again if another order took the account meanwhile; with `orders.override`, a `duplicateReason` restores it anyway. The agreement of a deleted order says so (`orderDeleted`), and can be read again and confirmed into a new order.
- Settings `FILE_STORAGE_DIR`, `AGREEMENT_MAX_MB`, `AGREEMENT_BATCH_LIMIT`, `AGREEMENT_RETENTION_DAYS`, `PDFTOTEXT_PATH` and `OCRMYPDF_PATH`. The server needs `poppler-utils`, `ocrmypdf` and `tesseract-ocr-eng`.
- An order number may be a K number (`K#######`) when the business rule `businessNumberMeaning` is `order_number`. The owner confirmed on 2026-12-22 that K numbers are order numbers; set the rule to "An order number" on Business rules (done on the development database). While the rule is `unconfirmed`, such a number is refused with a message saying so.
- `pnpm db:backup` also copies new uploaded files to `<folder>/files`.
- Database: tables `stored_files`, `upload_batches`, `agreement_items` and the append-only `extraction_runs`.

### Changed

- `admin`: the New order form is shared with the agreement review. Leaving a product empty now says "Required" instead of "Invalid UUID".
- The error `invalid_file` now covers any upload of the wrong type, not only CSV files. An import CSV is still limited to 10 MB.
- Cancelling an installed order whose commission is still expected now voids the commission status as well as its lines, as a system step (ADR 0008, item 14). A paid commission stays paid, and reconciliation rule R2 flags it.

### Fixed

- `admin`: the status dialog of an order with no next status says so, and its button is disabled until a status is chosen.
- `admin`: an agreement with no address read starts the review without an address section, so it no longer asks for a street, city and postal code that are not on the document. A missing province now says "Required" instead of listing every province code.

### Upgrade

1. Install `poppler-utils ocrmypdf tesseract-ocr-eng` on the server, create `/srv/crm/storage/files` owned by `crm` with mode 700, and set `FILE_STORAGE_DIR` (see `docs/DEPLOYMENT.md`). Copy the new `infra/systemd/crm-api.service`, which may write to `/srv/crm/storage`.
2. Use the new deploy and rollback commands in `docs/DEPLOYMENT.md`: they exclude `storage` from `rsync --delete`.
3. Back up, then run `pnpm db:deploy`. Migration `20261221150000_agreement_uploads` adds the four tables and grants the two new permissions. It only adds tables and rows, so the 0.14.0 code keeps working if you roll back.
4. On Business rules, set "A number such as K1234567 is" to "An order number" (confirmed by the owner), so agreements from the business portal save with their order number.

## [0.14.0] - 2026-12-21

### Added

- Closing a commission month (spec §7.6, ADR 0008): every order of the month is brought up to date, the tier is frozen and the month's lines are locked. A later change to one of its orders is written as a clawback, or a new line, in the first open month from today; each line shows the month it was earned for (`earnedMonth`). Any month can be closed, including the current one. Reopening is refused while a payout of the month is marked paid. `api`: `POST /commission/months/:month/close` and `/reopen`. `admin`: Close month and Reopen on the Commission month page.
- Agent payouts: an agent's closed month can be marked paid, with the amount, date, method and reference. A snapshot of the month's agent lines and what was owed is kept with it, and the difference between owed and paid shows as the variance. One payout per agent and month; unmark it, with a reason, to correct it. A payout counts as a payment in the agent's balance in the month it was paid, next to "Record payment". `api`: `GET /commission/months/:month/payouts`, `POST /commission/payouts` (with `Idempotency-Key`) and `PATCH /commission/payouts/:id`. `admin`: an "Agent payouts" view on the Commission month page, and the month payout on each agent's statement.
- Dealer P&L: twelve months of dealer commission, agent payouts, what the dealer keeps, clawbacks, amounts paid, tier and install count. `api`: `GET /commission/reports/dealer`. `admin`: Commission month → Dealer P&L.
- Monthly agent commission report as CSV: per agent and product, then owed, paid and variance. Audited. `api`: `GET /commission/reports/agents.csv`.
- Database: table `agent_payouts`; columns `commission_lines.earned_month`, `commission_periods.closed_at` and `closed_by`, and `agent_multipliers.live_key`; a foreign key and index on `commission_lines.rate_entry_id`; CHECKs that a closed month has its tier and closer, and that a live payout or multiplier has its key. Migration `20261221140000_commission_month_guard` adds a trigger that refuses a commission line in a closed month, and an index on `commission_lines.earned_month`.

### Fixed

- A rate corrected on the same day it starts now applies: the commission engine took the first entry saved for that date, while the rate card showed the last one.
- A disconnected order no longer loses its commission lines or lowers its month's install count. Money goes back only when the provider claws back.
- A line replaced for another reason, such as a multiplier change, keeps the rate it was written with. Before, it took a rate entered later, which could price a $0 line without the recalculation preview.
- A month's tier now uses the business rules in force at the end of that month, and its lines record that version. Before, a new version of the tier rules repriced every open month.
- Orders whose agent pay was posted to the ledger before 0.13.0 no longer get a second agent line, and their pay is taken back once when they stop earning, as before.
- Changing whether an agent earns a payout now reprices that agent's lines in open months.
- Recalculating a month needs `commission.view_dealer`, and writes only exactly what the preview showed, even if the worker changes an order in between.
- Two multipliers for the same agent, month and source can no longer be saved at the same time.
- The worker no longer overwrites an order's "Last changed" time when the order changed while it was being synced, and one failing order no longer holds up the rest of its month.
- The per-agent order count on the Commission month page counts the line's agent, like the amounts.
- `admin`: removing a multiplier asks for confirmation.
- A worker pass that started before a month was closed can no longer write lines into that month; the database refuses such a line too.
- Closing a month no longer holds every order of the month locked in one long transaction: orders are brought up to date one by one, then the month is frozen in a short transaction that refuses if anything changed meanwhile.
- Marking a payout and reopening the same month at the same time can no longer both succeed.
- An open month that holds lines landed from a closed month with another tier is no longer repriced on every worker pass.
- Recalculating a month no longer reprices the lines of a closed month that landed in it.
- Changing whether an agent earns a payout no longer reprices closed months when one of their orders is edited later.
- A payout can no longer be marked paid on a future date.
- An order paid on the old agent ledger stays there even after that pay was taken back, as the old poster never paid an order twice.
- The Dealer P&L reads each figure in one query for the whole range.
- `admin`: the refresh button on Agent payouts also refreshes the month's figures above the table.
- `admin`: an agent statement shows a dash, not "Not paid", in months with nothing earned.
- A missing required field now reads "Required" instead of "Invalid input: expected string, received undefined", in API problems and in the admin forms.

### Upgrade

- Run `pnpm db:deploy` for migrations `20261221130000_month_close_and_payouts` and `20261221140000_commission_month_guard`. The first adds the table and columns above and fills `agent_multipliers.live_key` for live multipliers. If two live multipliers share an agent, month and source, it stops: remove one of them first (on MySQL a failed migration can be half applied: restore the backup taken before the upgrade, as `docs/DEPLOYMENT.md` "11. Roll back" says, then run it again). The second adds the closed-month trigger and an index. Then restart `./run.sh`.

## [0.13.0] - 2026-12-21

### Added

- Commission engine, part one (spec `docs/NEW_PLAN.MD` §7 and §11, ADR 0008). Every installed order now gets commission lines in two layers: what the provider pays the dealer, at the tier of the install month, and what the dealer pays the agent. Lines are append-only: a change is written as a reversal and a new line, never an edit.
- Rate cards: one per agent and one per dealer tier, with a rate per product, and per lead source on agent cards. Rates are versions from a date; a new rate applies to installs from that date. `api`: `GET`, `POST /rate-cards/entries`. `admin`: Agent pay → Rate cards.
- Product commission modes: the product's own rate, the rate of another product, or a flat amount used when a card has no rate. `api`: `GET /commission/settings`, `PATCH /commission/products/:id`.
- Agents who earn no payout, such as the dealer's own login, get dealer lines only. `api`: `PATCH /commission/agents/:id`.
- Multipliers: raise or lower an agent's pay for a month, for every source or one. The month's agent lines are repriced by the worker. `api`: `GET`, `POST /multipliers` and `PATCH /multipliers/:id` (with `If-Match`).
- Commission month page: the tier and install count, what the dealer earns, what agents earn and what the dealer keeps, per agent, plus the month's multipliers. `api`: `GET /commission/months/:month` and `GET /commission/lines`.
- Recalculating a month: a preview lists every line that would change, and applying it needs the preview's checksum, so nothing changes that was not shown. It is audited. `api`: `POST /commission/months/:month/recalculate`. A past month before the start date can be brought in this way.
- Business rules: the commission start date, what the dealer tier counts (installed orders or product lines) and the install count each tier starts at. Defaults: tiers at 0, 200 and 250 installed orders.
- Database: tables `rate_card_entries`, `agent_multipliers`, `commission_periods` and `commission_lines`, with CHECKs on amounts and kinds, and triggers that refuse to change or delete lines and rate entries.

### Changed

- A product without a rate now earns a $0 line flagged "rate missing" instead of waiting for a rate. A rate set later does not change it until the month is recalculated. Agent pay shows how many lines of the month are at $0.
- Cancelling an installed order, or a provider clawback, voids its lines while the month is open. The agent's line follows only when the business rule says the agent's pay is taken back.
- Agent pay balances and statements now read agent commission lines as well as the ledger. Payments and adjustments stay in the ledger.
- A policy change to the tiers reprices every open month on the next worker pass.

### Removed

- `api`: `GET /agent-pay/rates`, `POST /agent-pay/rates` and `GET /agent-pay/waiting`, replaced by the rate cards. `waitingOrders` on `GET /agent-pay` is now `rateMissingLines`. The table `agent_rates` is no longer read and will be dropped in a later release.

### Upgrade

- Run `pnpm db:deploy` for migration `20261221120000_commission_engine`. It adds the four tables above, the columns `agents.earns_payout`, `orders.commission_rev`, `orders.commission_synced_version`, `products.commission_mode`, `products.commission_ref_product_id` and `products.flat_amount_cents`, with defaults, so existing rows need no backfill.
- Then restart `./run.sh`. On its first pass the worker saves today as the commission start date in a new business rules version, so the orders already installed get no lines. To bring an earlier month in, set its rates and recalculate it on the Commission month page.
- Enter the rate cards before the first installs, or recalculate the month afterwards: lines written without a rate stay at $0 until then.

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
