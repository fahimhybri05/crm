# ADR 0010: Leads, website content and outgoing email live in the CRM database

Status: accepted, 2026-12-22.

## Context

The client's spec (`docs/NEW_PLAN.MD` §4 and §9) adds a public website whose prices and settings are edited in the CRM, a lead form, and a leads inbox with conversion to orders. A new lead must be emailed to the owner. ADR 0003 keeps Phase 1 on the database alone. The owner chose on 2026-12-22:

- to ship in two parts: the CRM side first (M6a, 0.16.0), then the `website/` app (M6b);
- email through any SMTP server set in the environment, retried, and never lost; no email when no server is set;
- a honeypot, a minimum fill time and a per-address rate limit always, and Cloudflare Turnstile when its keys are set;
- to flag, not merge, a lead whose phone or email matches a lead from the last 30 days.

## Decision

1. **Lead statuses are configurable, stages are fixed.** `lead_statuses` mirrors `order_statuses` (ADR 0006): each status sits on a stage (`new`, `working`, `converted`, `closed`), one default per stage, and code reads only the stage. A lead reaches `converted` only when an order is created from it (`POST /orders` with `leadId`), in the order's transaction; a converted lead keeps its status.
2. **Who sees leads.** `leads.view` and `leads.manage` go to Super Admin, Admin and Employee; agents get none (spec §3.4 "confirm"). The per-user setting `can_view_leads` can take them away. A user who sees every order sees every lead; a narrower user sees the leads assigned to them; anything else is `404`. Contact details are masked in every response and shown only by `POST /leads/:id/reveal`, which is audited, as for customers.
3. **Duplicates** are found on save by phone (E.164) or lowercased email within `BusinessPolicy.leads.duplicateWindowDays` (30), and linked to the first lead of the chain. Nothing is merged.
4. **Website content.** `pricing_plans` is the single source of every price (integer cents, never deleted, hidden by `active` or `valid_until`; a promo price shows until `promo_ends_on`). Website settings are append-only versions in `site_settings_versions`, validated by one zod schema whose defaults fill fields added later. Only `cms.manage` (Super Admin) edits them.
5. **The public API** is `GET /public/site`, `GET /public/form-token` and `POST /public/leads`. The visitor's browser calls them directly (CORS for `WEBSITE_ORIGIN` on `/api/v1/public/*` only), so the rate limit and Turnstile see the visitor's address, not the website server's. The origin rule is browser protection, not abuse protection. The form token is the time it was issued, signed with `APP_SECRET`; a filled honeypot, or a token that is forged, younger than `LEAD_MIN_FILL_SECONDS` or older than a day, gets the normal answer and is saved nowhere. Turnstile is checked server-side when `TURNSTILE_SECRET` is set and a site key is saved; a failed or unreachable check refuses the lead (`captcha_failed`). Each lead keeps the consent text the person agreed to and when.
6. **Outbox relay.** A side effect is written to `outbox` in the transaction that causes it. The worker claims due messages one at a time (a conditional update on `attempts`), sends them, and records `sent`, `skipped` (no mail server, or nobody to tell) or, after five attempts with backoff of 1, 2, 4 and 8 minutes, `failed`. Failed messages are listed under Website settings and can be sent again. Delivery is at least once. Messages carry record ids only; the email holds the lead's service, the duplicate flag and a link, never the name or contact details (0.16.1).
7. **Recipients** are the addresses in Website settings, or else every active user whose role can manage users (the owner).
8. **Pages (0.17.0).** A website page is a row in `cms_pages` holding its blocks as JSON, validated on every save by one zod union in `packages/contracts` (spec §4.1: the content is CMS-driven, so design can change without code). Each save also writes the whole page to the append-only `cms_page_revisions`, so earlier content is never lost and can be restored by saving it again. Blocks that a later release no longer accepts are left out when read, not shown broken. Rich text is a small line-based format rendered as elements, never as HTML.
9. **The website app (0.17.0)** is a separate Next.js app in `website/`. It reads only the public endpoints, renders on request from fetches cached for a minute and tagged, and drops its cache when the worker posts `website.changed` to `WEBSITE_REVALIDATE_URL` with a shared secret. Its lead form posts from the visitor's browser to `WEBSITE_API_URL`; in production Nginx serves `/api/v1/public/` from the website's own name, so the CRM's address is not needed by visitors and the forwarded client address is trusted (`TRUST_PROXY`). The page layout follows the dealer's current site: the address comes first, then the contact details.

## Consequences

- The worker now talks to an SMTP server and, when Turnstile is on, the API talks to Cloudflare. Both have short timeouts; neither runs inside a database transaction.
- The outbox is the first real side-effect queue. Search indexing and notifications can be added as new topics; a move to BullMQ later changes only the relay.
- Lead retention is not decided (CLAUDE.md, unconfirmed rules). Leads are soft-deleted only; a purge comes with the personal-data retention decision.
