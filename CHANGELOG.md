# Changelog

This project follows [Semantic Versioning](https://semver.org).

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
