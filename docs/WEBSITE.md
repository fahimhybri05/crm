# Public website

This guide covers the public website, the CRM side that feeds it, and the API between them. It is
for developers who change the website and for whoever deploys and runs it.

- Product spec: `docs/NEW_PLAN.MD` §4 (website, CMS, pricing, leads).
- Design decisions: `docs/adr/0010-leads-and-website-content.md`.
- Full field-by-field API reference, generated from the contracts: `docs/api/website.md` and
  `docs/api/leads.md`. This guide explains how the pieces fit; the generated files are the
  authority on every field, limit and error code.
- Settings and deployment steps: `docs/DEPLOYMENT.md`.

Version: 0.17.1.

## Contents

1. [What it is](#1-what-it-is)
2. [Architecture](#2-architecture)
3. [Website routes](#3-website-routes)
4. [How a page is rendered](#4-how-a-page-is-rendered)
5. [Blocks](#5-blocks)
6. [The lead form](#6-the-lead-form)
   - [6a. The order status page](#6a-the-order-status-page)
   - [6b. The agent application page](#6b-the-agent-application-page)
7. [API: public endpoints](#7-api-public-endpoints)
8. [API: CRM endpoints (signed in)](#8-api-crm-endpoints-signed-in)
9. [Caching and refresh](#9-caching-and-refresh)
10. [Security](#10-security)
11. [Admin screens](#11-admin-screens)
12. [Data model](#12-data-model)
13. [Settings](#13-settings)
14. [Running and deploying](#14-running-and-deploying)
15. [Source map](#15-source-map)
16. [Testing](#16-testing)
17. [Troubleshooting](#17-troubleshooting)

## 1. What it is

The website is a separate Next.js app in `website/`. Its job is to collect leads. The visitor
enters their address first, then their name, phone, email and the service they want. The lead
goes straight into the CRM's leads inbox.

Nothing on the website is hard-coded:

- **Pages** are lists of blocks, edited in the CRM under Website pages.
- **Prices** come from Pricing plans.
- **Name, colours, contact details, footer, lead form wording and the provinces served** come
  from Website settings.

A change in the CRM shows on the website at once, or within a minute if the refresh hook is not
configured (section 9). The website has no database and no sign-in. It reads from the CRM's
public API, and the visitor's browser sends the lead form to the same API.

The website shows the "Rogers Authorized Dealer" line as text. It never uses the provider's logo.

## 2. Architecture

```
                     visitor's browser
                 │                      │
     page HTML   │                      │  GET  /api/v1/public/form-token
     (port 3001) │                      │  POST /api/v1/public/leads   (CORS: WEBSITE_ORIGIN)
                 ▼                      ▼
        ┌──────────────────┐    ┌──────────────────┐        ┌──────────┐
        │ website (Next.js)│───▶│ api (NestJS)     │───────▶│ database │
        │ website/         │    │ port 4000        │        └──────────┘
        └──────────────────┘    └──────────────────┘              ▲
                 ▲   server-side reads:                           │
                 │   GET /public/site, /public/pages/:slug        │
                 │                                                │
                 │ POST /api/revalidate          ┌────────────────┴─┐
                 └───────────────────────────────│ worker (outbox)  │
                   (x-revalidate-secret)         └──────────────────┘
```

| Part | Where | What it does |
| --- | --- | --- |
| Website | `website/`, port 3001 | Renders pages on the server from CRM reads; runs the lead form in the browser |
| API | `api/`, port 4000 | Serves the public endpoints, stores pages, plans, settings and leads |
| Worker | `api/src/worker.ts` | Relays outbox messages: refreshes the website's cache, emails new leads |
| Admin | `admin/`, port 3000 | Where staff edit pages, plans and settings and work the leads |
| Contracts | `packages/contracts` | zod schemas shared by all of the above (`cms.ts`, `website.ts`, `leads.ts`, `cms-starter.ts`) |

Data flow when someone edits a page:

1. The admin saves the page: `PUT /api/v1/cms-pages/:id`.
2. In one transaction the API updates `cms_pages`, adds a `cms_page_revisions` row, writes the
   audit entry and adds an outbox message `website.changed`.
3. The worker picks up the message and posts to the website's `POST /api/revalidate`.
4. The website drops its cached CRM reads. The next visitor gets the new page.

Data flow when a visitor sends the form:

1. When the form shows, the browser fetches a signed form token (`GET /public/form-token`).
2. On send, the browser posts the form with the token to `POST /public/leads`.
3. The API checks the honeypot, the token, the settings and Turnstile, normalises the phone,
   email and postal code, and saves the lead with its audit entry and an outbox message
   `lead.created`, all in one transaction.
4. The worker emails the new-lead notice when SMTP is set.
5. The lead appears in Leads, flagged as a possible duplicate when its phone or email matches a
   recent lead.

## 3. Website routes

All routes are served by `website/` on port 3001.

| Route | File | Rendering | What it shows |
| --- | --- | --- | --- |
| `/` | `src/app/page.tsx` | Dynamic | The published page with slug `home`. 404 when it is not published |
| `/:slug` | `src/app/[slug]/page.tsx` | Dynamic | The published page with that slug. 404 when it does not exist, is not published, or the slug is malformed |
| `/home` | `src/app/[slug]/page.tsx` | Redirect | 308 permanent redirect to `/`, so the front page has one address |
| `/sitemap.xml` | `src/app/sitemap.ts` | Dynamic | Every published page, `/` with priority 1, others 0.7, `lastmod` from the page's last save |
| `/robots.txt` | `src/app/robots.ts` | Static | Allows everything except `/api/`; points to the sitemap |
| `/order-status` | `src/app/order-status/page.tsx` | Dynamic | "Check your order": a customer enters their account number and the postal code of the service address and sees each order's stage and install date (section 6a). 404 while the page is switched off. Not indexed by search engines, not in the sitemap |
| `/become-an-agent` | `src/app/become-an-agent/page.tsx` | Dynamic | "Become an agent": the application form (section 6b). 404 while the page is switched off. In the sitemap with priority 0.5 when on |
| `POST /api/revalidate` | `src/app/api/revalidate/route.ts` | Route handler | Cache refresh hook for the CRM's worker (section 9). 401 without the right secret |
| any other path | `src/app/not-found.tsx` | — | "This page is not here", with a link home |
| render error | `src/app/error.tsx`, `global-error.tsx` | — | An error page with a retry button; the CRM being down lands here |

Page addresses (slugs) are lowercase letters, digits and single hyphens, at most 80 characters
(`PAGE_SLUG_PATTERN` in `packages/contracts/src/cms.ts`). `pagePath(slug)` turns a slug into its
path: `home` becomes `/`, anything else `/<slug>`. Both the website and the admin use that
function, so links always agree.

The website serves `order-status` and `become-an-agent` itself, and keeps `api`, `sitemap` and
`robots`. A CMS page cannot take one of those slugs (`RESERVED_PAGE_SLUGS`, refused with
`validation_failed` on `slug`), because the website's own route would hide it. When either page is
switched on, the footer's Pages list links to it.

### Starter pages

`POST /api/v1/cms-pages/starter` adds these pages with original starting text, unpublished. It adds
only the ones that do not exist, so it is safe to press twice.

| Slug | Path | Menu label (order) | Blocks |
| --- | --- | --- | --- |
| `home` | `/` | — | 7: hero with address form, plans, services, reasons, steps, questions, lead form |
| `internet` | `/internet` | Internet (10) | 3 |
| `tv` | `/tv` | TV (20) | 3 |
| `bundles` | `/bundles` | Bundles (30) | 3 |
| `business-internet` | `/business-internet` | Business (40) | 3 |
| `5g-home-internet` | `/5g-home-internet` | 5G Home (50) | 3 |
| `mobile` | `/mobile` | Mobile (60) | 3 |
| `faq` | `/faq` | FAQ (70) | 1 |
| `about` | `/about` | — | 1 |
| `contact` | `/contact` | Contact (90) | 1 |
| `privacy` | `/privacy` | — | 1 |
| `terms` | `/terms` | — | 1 |

The source is `packages/contracts/src/cms-starter.ts`. Privacy and Terms hold placeholder wording
that the dealer must replace with their own legal text before publishing.

## 4. How a page is rendered

Every request to `/` or `/:slug` runs on the server:

1. `src/proxy.ts` makes a fresh nonce and sets the content security policy (section 10).
2. `src/app/layout.tsx` reads the site (`getSite()`), sets the brand colours as CSS variables
   (`--brand`, `--accent`), and renders the header and footer.
3. The page reads its content (`getPage(slug)`). Both reads are cached for up to 60 seconds
   under the tag `cms` (section 9).
4. `src/components/page-view.tsx` renders:
   - LocalBusiness structured data (JSON-LD) on the front page only;
   - the page title as a heading when the first block is not a hero;
   - the blocks (`src/components/blocks.tsx`).
5. `src/lib/metadata.ts` sets the `<title>`, description, canonical link and Open Graph data.

### Header

- The logo (when `logoUrl` is set), the site name and, when it differs from the name, the dealer
  line.
- The menu: published pages with a menu label, except `home`, in menu order. Hidden below the
  large breakpoint, where a scrolling row of links shows under the header instead.
- The phone number as a `tel:` link, when set.
- "Check availability", which goes to `/#lead-form`.

### Footer

Name, tagline, dealer line, contact details, hours, the provinces served ("Serving Alberta and
the Northwest Territories."), the menu, social links, footer text, disclaimer and copyright line.

### Site name

`siteName(site)` in `src/lib/api.ts`: the brand name, else the legal name, else the dealer line.

### Search engines

| Output | Source |
| --- | --- |
| `<title>` | Page "Browser title", else the page title. Other pages get `<title> \| <site name>`; the front page uses its title alone |
| `<meta name="description">` | Page "Description" (up to 320 characters) |
| `<link rel="canonical">` | Page "Canonical address", else the page's own path |
| Open Graph | Title, description, path, share image (page "Share image address") |
| JSON-LD | `LocalBusiness` on `/`: name, legal name, URL, phone, email, address, logo, social links (`sameAs`) and provinces served (`areaServed`) |
| `metadataBase` | The first address in `WEBSITE_ORIGIN`, so canonical and sitemap URLs are absolute |

## 5. Blocks

A page holds up to 40 blocks, shown in order. The schema is `pageBlock` in
`packages/contracts/src/cms.ts`; the renderers are in `website/src/components/blocks.tsx`. Every
field is validated by the API on save and again when the website reads the page.

| Type | Editor name | Fields | Shows |
| --- | --- | --- | --- |
| `hero` | Hero | `headline` (200), `subheadline` (1000, optional), `highlights` (up to 6 × 80), `ctaLabel` (50, default "Check availability"), `imageUrl` (optional), `addressForm` (default on) | Big headline, "Plans from $X/mo." from the cheapest shown plan, highlight chips, and either the address form or a button to the form |
| `plans` | Plans | `heading`, `intro`, `categories` (1–7 of `internet`, `tv`, `bundle`, `business_internet`, `home_internet_5g`, `mobile`, `home_phone`), `limit` (1–24, default 6) | Plan cards: name, label, badge, price, regular price struck through during a promotion, promotion end date, features, "Get this plan". Hidden when no plan matches |
| `services` | Services | `heading`, `intro`, `items` (1–8: `title`, `text`, `href`, `linkLabel`) | A list of services, each with an optional link |
| `features` | Reasons | `heading`, `intro`, `items` (1–12: `title`, `text`) | Short points in two columns |
| `steps` | Steps | `heading`, `intro`, `items` (1–6: `title`, `text`) | Numbered steps |
| `faq` | Questions | `heading`, `items` (1–40: `question` 300, `answer` 3000) | Questions that open on a click (`<details>`) |
| `testimonials` | Testimonials | `heading`, `items` (1–12: `quote`, `name`, `place`) | Quotes |
| `richText` | Text | `heading` (optional), `body` (up to 20 000) | Paragraphs, headings and lists (format below) |
| `leadForm` | Lead form | `heading`, `intro`, `serviceInterest` (optional service code chosen in advance) | The full form: address and contact details on one step |
| `cta` | Call to action | `headline`, `text`, `ctaLabel`, `href` | A banner with one button |

Numbers in brackets are the most characters allowed.

### Links

`href` fields accept three forms (`linkTarget` in `cms.ts`):

- a page path: `/internet`, `/internet#plans`;
- a place on the page: `#lead-form`, `#faq`;
- a web address: `https://…` or `http://…`.

Anything else is refused, including `javascript:` addresses and paths that start with `//` (a
browser reads `//host` as another website). Web addresses open in the same tab with
`rel="noopener"`.

### Anchors

| Id | On |
| --- | --- |
| `lead-form` | The first form on the page: a hero with `addressForm`, or a lead form block |
| `plans`, `faq` | The first plans block and the first questions block. A second one gets `plans-3`, `faq-5` and so on, from its position |

Buttons that lead to the form ("Get this plan", a hero without a form) point to `#lead-form` when
the page has a form, otherwise to `/#lead-form` on the front page.

### Text format (`richText.body`)

Rendered as elements, never as HTML, so page text cannot run scripts.

```
A paragraph. Lines next to each other join into one paragraph.

## A heading
Text under the heading.

- A list item
- Another item
```

- A blank line separates paragraphs.
- A paragraph that starts with `## ` is a heading; the lines after it are its paragraph or list.
- A paragraph where every line starts with `- ` is a list.

### Blocks a newer release no longer reads

A page saved by a later release may hold a block type this release does not know. The API skips
such blocks when it serves the page and reports how many in `droppedBlocks`. The editor warns
that saving will remove them; the earlier revisions still hold them.

## 6. The lead form

`website/src/components/lead-form.tsx`, a client component.

### Two layouts

| Where | Steps |
| --- | --- |
| Hero (`addressForm` on) | 1. Address: street, city, province, postal code; "Check availability". 2. Contact: name, phone, email, service, message, consent; "Send my request". The address shows as a summary with "Change" |
| Lead form block | One step: the address (street optional), then the contact fields |

After a successful send the form shows "Request sent" and the success message from the settings.

### Checks in the browser

These are for the visitor's convenience. The API checks everything again.

| Field | Rule |
| --- | --- |
| Street | Required in the hero form |
| Province | Required. When Website settings list the provinces served, only those are offered, and any other is refused with "We do not serve … yet." |
| Postal code | Canadian format `A1A 1A1` (space or hyphen optional) |
| Name | Required |
| Phone | At least 10 digits |
| Email | Required only when the settings say so |
| Consent | Must be ticked |
| Turnstile | Must be completed when Turnstile is on |

On any error the form shows the message under the field and moves the cursor to the first field
to fix.

### What the browser sends

`POST {WEBSITE_API_URL}/public/leads` with JSON:

| Field | From |
| --- | --- |
| `name`, `phone`, `email`, `message` | The form |
| `address` | Street, city and province joined with commas |
| `postalCode` | The form |
| `serviceInterest` | The chosen service code, or the block's preset |
| `consent` | `true` |
| `sourcePage` | `window.location.href` (first 2000 characters) |
| `referrer` | `document.referrer` |
| `utm` | `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` from the page address |
| `website` | The honeypot: a field placed off-screen that people never fill in |
| `formToken` | From `GET /public/form-token` |
| `turnstileToken` | From the Turnstile widget, when on |

### Errors from the API

| Answer | The form shows |
| --- | --- |
| `validation_failed` on a field it shows | The message under that field. An address-field error in the hero form returns the visitor to the address step |
| `validation_failed` on another field | "The form could not be sent. Check your details and try again, or call us." |
| `captcha_failed` | "The spam check did not pass. Complete it again and send the form." |
| 429 | "Too many tries from your connection. Wait a minute and try again." |
| Anything else | "The form could not be sent. Try again, or call us." |
| No connection | "The form could not reach us. Check your connection and try again." |

After a refused send the form fetches a new token and resets Turnstile.

### The form token

- Fetched once when the form appears, and kept for every send from that form, retries included.
  Never fetch a new one after a send: a token younger than `LEAD_MIN_FILL_SECONDS` makes the
  send count as a bot, which is answered as if it worked and then dropped.
- Fetched again before sending when the one held is older than 23 hours (the API refuses tokens
  older than 24 hours).
- Format: `<13-digit issue time in ms>.<32 hex characters>`, an HMAC-SHA256 of the issue time with
  `APP_SECRET` (`api/src/website/form-token.ts`).
- It proves how long the visitor took. A form sent sooner than `LEAD_MIN_FILL_SECONDS` (default
  3) after the token was issued counts as a bot.
- It is not single-use: a token stays valid for 24 hours. The per-address rate limit bounds reuse.

### Turnstile

Turnstile is on only when both are set: the site key in Website settings and `TURNSTILE_SECRET`
on the API. Otherwise `GET /public/site` returns `turnstileSiteKey: null` and the widget does not
load. The script (`challenges.cloudflare.com/turnstile/v0/api.js`) loads only on the contact step.
The widget is removed and its token cleared when the form leaves that step.

## 6a. The order status page

Switched on in the admin under Website, Settings, "Order status page" (`statusLookup.enabled`,
off by default), with an optional intro line (`statusLookup.intro`).

The customer types the account number from their bill (`099-1234-5678`, `09912345678` or a
9-digit number) and the postal code of the service address. The browser checks the shape of both,
then sends them with the form token, the honeypot and the Turnstile answer to
`POST /public/order-status`.

What the answer shows, for at most 5 orders, newest sale first:

| Stage in the CRM | Shown as | Install date shown |
| --- | --- | --- |
| Draft | Not shown at all | — |
| Booked | Order received | No |
| Scheduled | Installation booked | Yes |
| Installed | Installed | Yes |
| Cancelled | Cancelled | No |
| Disconnected | Service ended | Yes |

Nothing else leaves the CRM: no name, address, products, agent, order number or money. Both the
account number and the postal code must match the same order; a mismatch answers "not found",
exactly as an unknown number does, so the page never says which of the two was wrong.

Guessing is limited three ways:

1. The per-IP rate limit of the endpoint (10 a minute).
2. Failed lookups for one account number, from any address, within the window: past the limit,
   that number is refused.
3. Failed lookups from one address within the window: past the limit, that address is refused.
   An IPv6 address counts by its /64, because one host usually holds the whole block.

The limits are Business rules, `statusLookup` (admin: Business rules, "Order status page"):
`failuresPerAccount` (5 to start), `failuresPerClient` (20), `windowMinutes` (60) and `maxOrders`
(5, the most orders one answer shows). A locked lookup answers `429 rate_limited`, and the page
asks the customer to wait and try again, or call.

How tries are counted: every try writes a row to `status_lookups` before anything is counted, and
a try that finds an order writes a second row marking it found. Failures are tries minus finds
within the window, the try being decided included. Because each try is written first, tries sent
at the same moment see each other and cannot all slip under the limit. A refused try counts too,
so a lock lasts until the window has passed since the last tries.

Trade-off to know: someone who types a customer's account number with wrong postal codes locks
that number for everyone, the real customer included, until the window passes. A found answer
cannot bypass the lock, because that would tell a guesser which postal code is right.

Form tokens can be reused for 24 hours, so without Turnstile these limits are the only check on
guessing. The per-address limit needs the real client address: run the API behind the reverse
proxy on the same machine with `TRUST_PROXY=true` (see `docs/DEPLOYMENT.md`). Without it, or
behind a proxy or CDN on another machine, every visitor shares one address, and one visitor's
failures lock the page for all.

The account number and the IP address are stored only as keyed hashes (HMAC-SHA256 with
`APP_SECRET`), never as written, so the log can count tries without holding either. The table is
append-only and grows by one or two rows per lookup. Only the last window of rows is ever read.
The worker deletes rows older than the Business rules period (`retention.lookupLogDays`, 30 days
by default, at least 7) once a day; the database refuses any update, and any delete of a row
younger than 7 days (ADR 0013).

## 6b. The agent application page

Switched on under Website, Settings, "Become an agent" (`recruitment.enabled`, off by default).
The settings also hold the intro text above the form (`recruitment.intro`), the consent sentence
the applicant ticks (`recruitment.consentText`) and the message shown after sending
(`recruitment.successMessage`).

The form asks for a name, phone, email, and optionally the city, sales experience and a message.
It carries the same spam protection as the lead form: the form token, the `website` honeypot and
Turnstile when a site key is set. A bot that fills the honeypot is answered as if the application
was received, and nothing is saved.

`POST /public/agent-applications` validates the phone (E.164, Canada by default) and email,
stores the application with the consent text as shown and the time it was given, and writes the
audit entry `applicant.received`. It answers `202` with the success message. Applicants show in
the admin's Applicants inbox, and users who manage applications get an email with a link to it
(no applicant details), unless they switched it off under Your account.

## 7. API: public endpoints

No sign-in. Base path `/api/v1`. Browsers may call these only from an address in
`WEBSITE_ORIGIN` (CORS). Rate limits are per client address, per minute.

### `GET /public/site`

Website settings, the plans to show and the published pages. The website reads it on every
render (cached, section 9).

- **Rate limit:** 600 a minute (the default).
- **Plans:** active plans whose `validUntil` is today or later in business time
  (`BusinessPolicy.timezone`), sorted by category, then `sortOrder`. A promotion whose
  `promoEndsOn` has passed is left out (`promoPriceCents: null`).
- **Pages:** published pages, in menu order: `slug`, `title`, `navLabel`, `navOrder`,
  `updatedAt`.
- **Settings:** everything in Website settings except `leadForm.notifyEmails`, which stays
  private. `turnstileSiteKey` is null unless the API can check Turnstile answers.

```bash
curl -s http://127.0.0.1:4000/api/v1/public/site
```

```json
{
  "settings": {
    "dealerLabel": "Rogers Authorized Dealer",
    "brandName": "Prime Connect",
    "tagline": null,
    "legalName": "Prime Connect Inc.",
    "phone": "+16045550100",
    "email": "hello@example.com",
    "address": null,
    "hours": "Mon–Sat, 9 a.m. to 7 p.m.",
    "serviceProvinces": ["BC", "ON"],
    "socialLinks": [],
    "logoUrl": null,
    "faviconUrl": null,
    "colours": { "primary": "#0b4f6c", "accent": "#f2a541" },
    "footerText": null,
    "disclaimer": null,
    "leadForm": {
      "emailRequired": false,
      "services": [{ "code": "internet", "label": "Internet" }],
      "consentText": "I agree to be contacted…",
      "successMessage": "Thank you. We will call you within one business day."
    },
    "turnstileSiteKey": null
  },
  "plans": [
    {
      "id": "01900000-0000-7000-8000-000000000001",
      "category": "internet",
      "name": "Internet 1.5 Gbps",
      "label": "1.5 Gbps",
      "currency": "CAD",
      "monthlyPriceCents": 9500,
      "promoPriceCents": 7000,
      "promoEndsOn": "2027-01-31",
      "features": ["Unlimited usage"],
      "badge": "Most popular"
    }
  ],
  "pages": [
    { "slug": "home", "title": "Home", "navLabel": null, "navOrder": 0, "updatedAt": "2026-12-22T07:31:32.712Z" }
  ]
}
```

### `GET /public/pages/:slug`

One published page with its blocks.

- **Rate limit:** 600 a minute.
- **404 `not_found`** when the page does not exist, is soft-deleted or is not published.
- **Response:** `slug`, `title`, `seoTitle`, `metaDescription`, `ogImageUrl`, `canonicalUrl`,
  `blocks`, `updatedAt`. Blocks this release cannot read are left out.

```bash
curl -s http://127.0.0.1:4000/api/v1/public/pages/internet
```

### `GET /public/form-token`

- **Rate limit:** 30 a minute.
- **Response:** `{ "token": "1798012345678.4f1c0b6a9e2d7c35a1b84f1c0b6a9e2d" }`.

### `POST /public/leads`

Sends the lead form.

- **Rate limit:** 5 a minute.
- **Success:** `202` with `{ "message": "<success message from the settings>" }`.
- **Body:** see section 6 and `docs/api/website.md` for every limit.

Order of checks:

1. Body validation (zod). Failure: `400 validation_failed` with `issues[].path`.
2. Honeypot filled, or form token malformed, forged, younger than `LEAD_MIN_FILL_SECONDS` or older
   than 24 hours: the API answers `202` with the normal message and saves nothing. Bots learn
   nothing from the answer.
3. Email required by the settings but missing: `400`, path `email`.
4. `serviceInterest` not in the settings' service list: `400`, path `serviceInterest`.
5. Phone (E.164, Canada default), email and postal code (`A1A 1A1`) are normalised. Failure:
   `400` on that field.
6. Turnstile, when on: missing or rejected token: `400 captcha_failed`.
7. The lead is saved in one transaction:
   - status: the default lead status ("New");
   - channel `website`; source page, referrer and UTM values; the consent text shown and when it
     was given; the client address;
   - `duplicateOf` the earliest matching lead when the phone or email matches a lead from the
     last `leads.duplicateWindowDays` days (Business rules, default 30);
   - audit entry `lead.created` (by the system, with the client address and policy version);
   - outbox message `lead.created`.

```bash
TOKEN=$(curl -s http://127.0.0.1:4000/api/v1/public/form-token | jq -r .token)
sleep 4
curl -s -X POST http://127.0.0.1:4000/api/v1/public/leads \
  -H 'Content-Type: application/json' \
  -d "{\"name\":\"Sam Tester\",\"phone\":\"604 555 0100\",\"postalCode\":\"V6B 1A1\",
       \"consent\":true,\"formToken\":\"$TOKEN\"}"
```

Use synthetic names and numbers only when testing.

### `POST /public/order-status`

Rate limit: 10 a minute per IP. Answers `404 not_found` while the page is switched off.

| Field | Type | Notes |
| --- | --- | --- |
| `accountNumber` | string | As on the bill; spaces and hyphens are ignored |
| `postalCode` | string | Canadian postal code, any spacing or case |
| `formToken` | string | From `GET /public/form-token` |
| `website` | string or null | The honeypot; must stay empty |
| `turnstileToken` | string or null | Required when Turnstile is on |

Answer `200`: `{ "found": true, "orders": [{ "stage": "Installation booked", "installDate": "2026-12-28" }] }`,
or `{ "found": false, "orders": [] }`. `installDate` is a business date or null. Errors:
`validation_failed`, `captcha_failed`, `not_found`, `rate_limited` (also after too many failed
lookups, section 6a).

### `POST /public/agent-applications`

Rate limit: 5 a minute per IP. Answers `404 not_found` while the page is switched off.

| Field | Type | Notes |
| --- | --- | --- |
| `name` | string | Required |
| `phone` | string | Required; must parse as a phone number |
| `email` | string | Required |
| `city`, `experience`, `message` | string or null | Optional |
| `consent` | `true` | Required |
| `sourcePage` | string or null | The page address the form was sent from |
| `formToken`, `website`, `turnstileToken` | | As for the lead form |

Answer `202`: `{ "message": "<the success message from the settings>" }`. Errors:
`validation_failed`, `captcha_failed`, `not_found`, `rate_limited`.

### Errors

All errors are RFC 9457 problem+json with a stable `code`:

| Code | Status | When |
| --- | --- | --- |
| `validation_failed` | 400 | A field is missing or wrong; `issues[]` names each |
| `captcha_failed` | 400 | Turnstile is on and the answer did not pass |
| `not_found` | 404 | No published page with that slug |
| `rate_limited` | 429 | Over the per-minute limit |
| `internal_error` | 500 | Anything unexpected; logged without personal data |

## 8. API: CRM endpoints (signed in)

These need a signed-in session (cookie), two-factor where the role needs it, and the permission
listed. Writes need the `If-Match` header with the version read; a stale version answers
`409 version_conflict`. A browser request whose `Origin` is a website address
(`WEBSITE_ORIGIN`) is refused with `403 origin_not_allowed`.

### Website pages (`cms.manage`)

| Method and path | What it does |
| --- | --- |
| `GET /cms-pages` | Every page (not soft-deleted), with `blockCount`, plus `missingStarterPages`: starter slugs that do not exist yet |
| `GET /cms-pages/:id` | One page with its blocks and `droppedBlocks` |
| `POST /cms-pages` | Add a page: `slug`, `title`, `blocks` (others default). Starts unpublished. `409 already_exists` when the slug is taken |
| `PUT /cms-pages/:id` | Save the whole page (`If-Match`). `published` and `navOrder` are required, so a save never unpublishes a page by leaving them out. The front page keeps the slug `home` |
| `GET /cms-pages/:id/revisions` | Saved revisions, newest first. Paginated: `?cursor&limit` (limit 1–200, default 50) |
| `GET /cms-pages/:id/revisions/:version` | One revision with its full content |
| `POST /cms-pages/starter` | Add the starter pages that do not exist; answers `{ created: [slugs] }` |

Every add and save writes, in one transaction: the page, a revision row (`version`, full content,
who, when), an audit entry (`cms_page.created` / `cms_page.saved`, and `cms_page.starter_added` for
starter pages; the block content is noted as
changed, not copied) and an outbox message `website.changed` with the affected paths.

Bringing back an old version: open it in the editor and save. That makes a new revision; the
history is never rewritten.

### Pricing plans (`cms.manage`)

| Method and path | What it does |
| --- | --- |
| `GET /pricing-plans` | Every plan, with `shown` (active and not past `validUntil`) |
| `POST /pricing-plans` | Add a plan. Money is integer cents; `currency` is the business currency |
| `PATCH /pricing-plans/:id` | Change a plan (`If-Match`); send only what changes. A promo price must be below the monthly price |

Plans are never deleted. Set `active: false` to take one off the website. `productId` optionally
links a plan to an order product. Each add or change enqueues `website.changed`.

### Website settings (`cms.manage`)

| Method and path | What it does |
| --- | --- |
| `GET /site-settings` | The current settings and their `version` (0 before the first save) |
| `PUT /site-settings` | Save a new version (`If-Match`). The body replaces the settings; fields left out get their default |

Settings are versioned: each save adds a `site_settings_versions` row and never changes an old
one. The audit entry records the new-lead email list as a count and fingerprint, never the
addresses. Each save enqueues `website.changed`.

### Leads (`leads.view`, `leads.manage`)

| Method and path | Permission | What it does |
| --- | --- | --- |
| `GET /leads` | `leads.view` | Newest first, cursor-paginated. Filters: `statusId`, `stage`, `assignee` (`me`, `none` or a user id), `service`, `createdFrom`, `createdTo`, `followUp` (`today`, `overdue`), `duplicates`, `q` (name; searching by phone or email needs `customers.unmask`) |
| `GET /leads/counts` | `leads.view` | New, follow up today and overdue counts for the inbox |
| `GET /leads/assignees` | `leads.view` | Users a lead can be assigned to |
| `GET /leads/:id` | `leads.view` | One lead with its notes, duplicate link and converted order |
| `POST /leads` | `leads.manage` | Enter a lead by hand (channel `manual`) |
| `PATCH /leads/:id` | `leads.manage` | Status, assignee, follow-up date, contact fields (`If-Match`) |
| `POST /leads/:id/reveal` | `customers.unmask` | Show the full phone and email; audited |
| `POST /leads/:id/notes` | `leads.manage` | Add a note (append-only) |
| `GET /lead-statuses` | `leads.view` | The configurable lead statuses |
| `POST /lead-statuses`, `PATCH /lead-statuses/:id` | `reference.manage` | Add, rename, reorder, colour or retire a status |

Phone and email are masked (`••• ••• 0199`) for users without `customers.unmask`. A user whose
order scope is not "all" sees only leads assigned to them. Converting a lead to an order is done
from the new-order screen (`/orders/new?lead=<id>`); the order and lead link both ways, and
deleting that order reopens the lead.

The full reference, with every field and error code, is in `docs/api/leads.md`.

### Applicants (`applicants.view`, `applicants.manage`)

| Method and path | Permission | What it does |
| --- | --- | --- |
| `GET /applicants` | `applicants.view` | Newest first, cursor-paginated. Filters: `status`, `open` (true: new, reviewing, interview), `assignee` (`me`, `none` or a user id), `q` (name, phone or email) |
| `GET /applicants/assignees` | `applicants.view` | Users who may handle applicants (their role has `applicants.manage`) |
| `GET /applicants/:id` | `applicants.view` | One application with its latest 200 notes, consent and linked agent |
| `PATCH /applicants/:id` | `applicants.manage` | Status, assignee, or the agent created for the applicant (`If-Match`). An agent can be linked only once the status is `accepted`, and to one application only |
| `POST /applicants/:id/notes` | `applicants.manage` | Add a note (append-only) |

Statuses: `new`, `reviewing`, `interview`, `accepted`, `declined`. Any status may follow any
other, on purpose: the inbox is a working list, not a workflow with rules. Moving an application
away from `accepted` must also unlink its agent (`agentId: null`); the admin does that for you. Super Admin and Admin have both
permissions; Auditor can view. Applications are never deleted (soft delete only, enforced by a
database trigger), and every change is audited (`applicant.updated`, `applicant.note_added`). The
agent itself is created on the Agents and sources page as usual, then linked here.

### Outbox (`users.manage`)

`GET /outbox` lists the outbox messages (`website.changed`, `lead.created`) with status `pending`,
`sent`, `skipped` or `failed`, attempts and last error. `POST /outbox/:id/retry` sends a failed
one again. See `docs/api/outbox.md`.

## 9. Caching and refresh

| What | How long | Where |
| --- | --- | --- |
| `GET /public/site` and `GET /public/pages/:slug` reads | Up to 60 s, tag `cms` | `website/src/lib/api.ts` (`next: { revalidate: 60, tags: ['cms'] }`) |
| Page HTML | Not cached: rendered per request (`dynamic = 'force-dynamic'`) from the cached reads | `website/src/app/layout.tsx` |
| Sitemap | Rendered per request | `website/src/app/sitemap.ts` |

The build never calls the CRM, so `pnpm build` works with the API stopped.

### The refresh hook

When `WEBSITE_REVALIDATE_URL` and `WEBSITE_REVALIDATE_SECRET` are both set on the API:

1. A page, plan or settings save adds an outbox message `website.changed` in its transaction.
2. The worker posts `{"paths": [...]}` to `WEBSITE_REVALIDATE_URL` with header
   `x-revalidate-secret: <secret>`, with a 10-second timeout.
3. The website compares the secret in constant time. On a match it expires the `cms` tag and the
   whole layout, and answers `{"refreshed": true}`. Otherwise `401 {"refreshed": false}`.
4. A failed post is retried with backoff, up to 5 attempts, then the message is marked `failed`
   and shows in the outbox list.

Without the two settings the worker marks the message `skipped` and changes show within 60
seconds. The API refuses to start with only one of the two set.

Every page is refreshed, not only the one saved, because prices, the menu and settings appear on
every page.

## 10. Security

### Content security policy (`website/src/proxy.ts`)

Set on every page response, with a new nonce per request:

```
default-src 'self';
script-src 'self' 'nonce-<random>' 'strict-dynamic' https://challenges.cloudflare.com;
style-src 'self' 'unsafe-inline';
img-src 'self' data: https:;
font-src 'self';
connect-src 'self' <API origin> https://challenges.cloudflare.com;
frame-src https://challenges.cloudflare.com;
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

Also `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`.
The `<API origin>` comes from `WEBSITE_API_URL` (else `API_URL`). In development `'unsafe-eval'`
is added for Next.js.

### CORS on the API

`@fastify/cors` sends CORS headers only for `/api/v1/public/*`, and only to the addresses in
`WEBSITE_ORIGIN`: methods GET and POST, header `content-type`, no credentials, cached 10 minutes.
Every other API path sends no CORS headers, and the access guard refuses a request from a website
origin to a non-public path (`origin_not_allowed`).

CORS is a browser rule. Scripts send no origin, so the form is protected by the honeypot, the
signed form token, the rate limit and Turnstile.

### Content safety

- Page text is rendered as React text nodes. No page or settings field is ever inserted as HTML.
- The one `dangerouslySetInnerHTML`, the JSON-LD script, escapes `<` so settings text cannot close
  the script element.
- Links are restricted to page paths, anchors and http(s) addresses (section 5).
- Image fields (`imageUrl`, `ogImageUrl`, `logoUrl`, `faviconUrl`) accept http(s) addresses only.

### Personal data

- The website stores nothing about visitors: no cookies, no localStorage, no analytics.
- The lead is sent once, from the browser to the API. It is never in a URL.
- The new-lead email holds no name or postal code; its subject is "New lead in the CRM" and it
  links to the CRM.
- Who gets new-lead emails (`notifyEmails`) is never sent to the website.
- Audit entries for lead changes hide the name, postal code and search text.

### Behind Nginx

`infra/nginx/website.conf` passes `/api/v1/public/` to the API and everything else to the
website, and answers 404 for `/api/revalidate`, so only the worker on the same machine can call
the refresh hook. It replaces `X-Forwarded-For` with the real client address, which the API's
rate limit uses (`TRUST_PROXY=true`).

## 11. Admin screens

| Path (admin, port 3000) | Screen | Permission |
| --- | --- | --- |
| `/website/pages` | Website pages: list, "Add starter pages", "New page" | `cms.manage` |
| `/website/pages/:id` | Page editor | `cms.manage` |
| `/website/pricing` | Pricing plans | `cms.manage` |
| `/website` | Website settings | `cms.manage` |
| `/leads` | Leads inbox with New, Follow up today and Overdue counters | `leads.view` |
| `/leads/:id` | One lead: details, notes, status, follow-up, convert to order | `leads.view` |
| `/leads/statuses` | Lead statuses | `reference.manage` |

### Page editor

- **Left:** the blocks in order. Each has move up, move down and remove. Remove asks first,
  naming the block. "Add a block" picks a kind and appends it with starting text.
- **Right:** Page (title, address, published, menu label, menu order), Search engines (browser
  title, description, share image, canonical address) and Earlier versions (newest first, 20 at
  a time, "Newer" and "Older").
- **Save page** is enabled when something changed. Server validation errors show under the
  matching field.
- **Conflicts:** when someone else saved first, the editor says so and offers "Reload page"; the
  changes in the editor are not kept.
- **Leaving:** the browser asks before leaving with unsaved changes.
- **Earlier versions:** "Open" loads a version's content into the editor. The address and
  published state stay as they are now. Save to make it the page again.
- **Short points** and similar lists take one item per line.

## 12. Data model

PostgreSQL and MySQL. Every table has `id` (UUIDv7), `created_at`, `updated_at`, `deleted_at`,
`created_by` and `version` unless noted.

| Table | Purpose | Notes |
| --- | --- | --- |
| `cms_pages` | One row per page | `slug` unique and CHECKed against the slug format; `blocks` JSON; `published`; `nav_label`, `nav_order`; SEO fields. Soft delete only: a trigger refuses hard deletes |
| `cms_page_revisions` | Every saved version of a page | `page_id`, `version` (unique together), full `content` JSON, `created_by`, `created_at`. Append-only: triggers refuse UPDATE and DELETE |
| `pricing_plans` | Plans shown on the website | Cents (`bigint`), currency, promo, features JSON, `active`, `valid_until`, optional `product_id` |
| `site_settings_versions` | Website settings, one row per saved version | `version` primary key; append-only |
| `leads` | Leads from the website and entered by hand | Normalised phone (E.164), email, postal code; status; assignee; follow-up date; `duplicate_of_id`; consent text and time; source page, referrer, UTM; converted order |
| `lead_notes` | Notes on a lead | Append-only |
| `lead_statuses` | Configurable lead statuses | One default for new leads |
| `outbox` | Side effects after commit | Topics `website.changed`, `lead.created` |

Migrations: `20261222061751_website_leads` (plans, settings, leads, statuses, notes, outbox) and
`20261222065117_cms_pages` (pages, revisions), in `packages/db/prisma/{postgresql,mysql}/migrations`.

## 13. Settings

Environment variables in `.env` (read by the API, the worker and the website). Full table:
`docs/DEPLOYMENT.md` section 4.

| Setting | Used by | Meaning |
| --- | --- | --- |
| `WEBSITE_ORIGIN` | API, website | The website's address(es), comma-separated. CORS for the public endpoints; the first one is the canonical address for the sitemap and links |
| `WEBSITE_API_URL` | Website | The API address the visitor's browser uses, ending in `/api/v1`. Behind Nginx it is the website's own address. Required for the built website; in `pnpm dev` it defaults to `API_URL` |
| `API_URL` | Website | How the website server reaches the API (default `http://127.0.0.1:4000`) |
| `WEBSITE_PORT` | `run.sh` | The website's port (default 3001) |
| `WEBSITE_REVALIDATE_URL` | Worker | The refresh hook, such as `http://127.0.0.1:3001/api/revalidate` |
| `WEBSITE_REVALIDATE_SECRET` | Worker, website | 32+ random characters, the same for both. Set both refresh settings or neither |
| `LEAD_MIN_FILL_SECONDS` | API | Fastest a person can fill the form (default 3, 0–600) |
| `TURNSTILE_SECRET` | API | Cloudflare Turnstile secret; Turnstile is on when this and the site key are set |
| `TURNSTILE_VERIFY_URL` | API | Override for tests only |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Worker | New-lead email. Without `SMTP_HOST` nothing is emailed |
| `APP_SECRET` | API | Signs form tokens (and sessions) |
| `TRUST_PROXY` | API | Read the client address from Nginx, for rate limits |

Business rules (CRM, Business rules screen): `leads.duplicateWindowDays` (default 30) and
`timezone` (for plan and promotion end dates).

Website settings (CRM, Website settings screen): see `GET /site-settings` in
`docs/api/website.md`.

## 14. Running and deploying

### Development

```bash
pnpm i
pnpm --filter @crm/website dev     # http://127.0.0.1:3001, reloads on change
```

The API must be running (`pnpm dev` starts the API, worker and admin). The website reads `../.env`.

### One machine, built

```bash
./run.sh            # builds and starts api, worker, admin and website
```

`run.sh` checks that port `WEBSITE_PORT` is free and that the website build exists.

### Production

1. Set `WEBSITE_ORIGIN`, `WEBSITE_API_URL`, `WEBSITE_REVALIDATE_URL` and
   `WEBSITE_REVALIDATE_SECRET` in `/srv/crm/.env`, and `TURNSTILE_SECRET` and the SMTP settings.
2. Build: `pnpm build` (includes the website).
3. Install `infra/systemd/crm-website.service` (runs `next start` on 127.0.0.1:3001 as user
   `crm`, sandboxed, writable only in `website/.next`), then
   `sudo systemctl enable --now crm-website`.
4. Install `infra/nginx/website.conf` as the site for the public domain and run Certbot.
5. Restart `crm-api`, `crm-worker` and `crm-website` after any settings change.
6. In the CRM: Website pages, "Add starter pages", edit and publish each page; add Pricing plans;
   fill in Website settings (name, phone, provinces served, Turnstile site key).

### Upgrade to 0.17.0

Back up the database, then run `pnpm db:deploy` (migration `20261222065117_cms_pages`, add-only).

## 15. Source map

### Website (`website/src`)

| File | Role |
| --- | --- |
| `app/layout.tsx` | Root layout: site metadata, brand colours, skip link, header, footer |
| `app/page.tsx` | Front page (`home`) |
| `app/[slug]/page.tsx` | Every other page; `/home` redirect |
| `app/sitemap.ts`, `app/robots.ts` | Search engine files |
| `app/api/revalidate/route.ts` | Cache refresh hook |
| `app/not-found.tsx`, `app/error.tsx`, `app/global-error.tsx` | 404 and error pages |
| `app/globals.css` | Tailwind v4 theme: colours, fonts, `.btn`, `.field`, `.label-card` |
| `components/page-view.tsx` | A page: JSON-LD, title, blocks |
| `components/blocks.tsx` | Block renderers, anchors, form links |
| `components/lead-form.tsx` | The lead form, form token and Turnstile hooks |
| `components/header.tsx`, `components/footer.tsx` | Header and footer; province names |
| `components/rich-text.tsx` | The text format |
| `components/json-ld.tsx` | LocalBusiness structured data |
| `lib/api.ts` | Cached CRM reads, `pagePath`, `siteName` |
| `lib/config.ts` | Addresses and the refresh secret from the environment |
| `lib/metadata.ts` | Per-page metadata |
| `lib/format.ts` | Prices, dates, `tel:` links |
| `proxy.ts` | CSP and security headers |

### API (`api/src`)

| File | Role |
| --- | --- |
| `cms/cms.controller.ts`, `cms/cms.service.ts` | Pages, revisions, starter pages, public page read |
| `website/website.controller.ts` | Pricing plans, site settings, public site, form token, lead form |
| `website/site-settings.ts` | Loading the current settings version |
| `website/form-token.ts` | Issuing and checking form tokens |
| `leads/leads.controller.ts`, `leads/leads.service.ts` | Leads inbox, notes, statuses, duplicates |
| `outbox/outbox.ts`, `outbox/outbox-relay.ts` | Outbox topics and the relay (refresh hook, email) |
| `app.ts` | CORS registration, rate limits |
| `config.ts` | Environment settings |

### Contracts (`packages/contracts/src`)

| File | Role |
| --- | --- |
| `cms.ts` | Blocks, page body, `linkTarget`, `PAGE_SLUG_PATTERN`, `pagePath`, CMS and public page endpoints |
| `cms-starter.ts` | Starter page content |
| `website.ts` | Plans, site settings, public site, form token and lead form endpoints, outbox list |
| `leads.ts` | Leads and lead statuses endpoints |

### Admin (`admin/src`)

| File | Role |
| --- | --- |
| `features/cms-pages.tsx` | Website pages list and page editor |
| `features/website.tsx` | Pricing plans and Website settings |
| `features/leads.tsx` | Leads inbox, lead detail, lead statuses |
| `app/(app)/website/**`, `app/(app)/leads/**` | Routes |

## 16. Testing

```bash
pnpm test                                        # everything, on PostgreSQL and MySQL
cd api && pnpm exec vitest run test/api.test.ts -t "website|lead|CMS|pages"
pnpm --filter @crm/website typecheck
cd website && pnpm build
```

The API tests (`api/test/api.test.ts`) cover, on both databases:

- starter pages, publishing, the public page read and the site's page list;
- revisions, paging, loading an old version;
- version conflicts, duplicate slugs, the front-page slug rule;
- refused links (`javascript:`, `//host`), over-long titles, a save without `published`;
- the refresh hook call with the secret (a stand-in server in `api/test/harness.ts`);
- the lead form: honeypot, form token age, Turnstile pass and fail (stand-in), service list,
  duplicates, CORS headers and `origin_not_allowed`;
- settings versions and the private new-lead email list.

Use synthetic names, phones and addresses only. Real customer data in `resources/` never goes into
tests, fixtures or logs.

## 17. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `/` shows "This page is not here" | The page `home` is not published. Publish it under Website pages |
| A menu link shows "This page is not here" | That page is not published |
| Plans section missing | No active plan in the block's categories, or all past `validUntil`. Check Pricing plans |
| Every page shows the error page | The website cannot reach the API at `API_URL`, or `/public/site` failed. Check `crm-api` and the logs |
| Pages with a form fail in production with "Set WEBSITE_API_URL…" | `WEBSITE_API_URL` is not set for the website |
| The form says "The form could not reach us" | The browser cannot reach `WEBSITE_API_URL`, or CORS refused it: the page's address must be in `WEBSITE_ORIGIN`. Check the browser console |
| The form says it was sent but no lead arrives | The honeypot was filled (an autofill extension), the clock between servers is off, or the form was sent faster than `LEAD_MIN_FILL_SECONDS`. These are answered like a success by design |
| "The spam check did not pass" every time | Turnstile site key and `TURNSTILE_SECRET` do not belong to the same Cloudflare widget, or the domain is not listed on the widget |
| Changes take up to a minute to show | The refresh settings are not set, or the worker is stopped. Check the outbox list for `website.changed` messages |
| Outbox shows `website.changed` failed | The worker cannot reach `WEBSITE_REVALIDATE_URL`, or the secret differs between the API and the website. Both read the same `.env` |
| The API does not start: "Set both WEBSITE_REVALIDATE_URL and WEBSITE_REVALIDATE_SECRET, or neither" | Only one of the two is set |
| No new-lead email | `SMTP_HOST` is not set (the message is `skipped`), the SMTP login failed (`failed`, with the reason, in the outbox list), or the owner switched "New lead from the website" off under Your account, Email notifications, and no new-lead email list is set |
| "Too many tries from your connection" | More than 5 sends a minute from one address. Behind Nginx, check `TRUST_PROXY=true`, or every visitor shares Nginx's address |
