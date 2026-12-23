# ADR 0014: The phone app is part of the admin app and keeps no data on the device

Status: accepted, 2026-12-23.

## Context

The spec asks for a phone-friendly agent dashboard that can be installed on a home screen (Phase 3, "mobile layout of the agent dashboard as a PWA"). The owner chose it for M9c (0.26.0). An agent needs four things on the phone: the week's installs, their own orders, a new-order form and their pay. Every one already has an endpoint, limited by the API to the agent's own orders (ADR 0005). CLAUDE.md forbids personal data in client storage.

## Decision

1. **Pages of the admin app, not a new app.** The phone app is the route group `admin/src/app/(phone)` under `/m`, with its own frame (a bottom tab bar) instead of the CRM's side menu. It uses the same session cookie, permissions, typed API client and order form. There is no new server, port or setting.
2. **Installable through a manifest and a service worker.** `/manifest.webmanifest` starts at `/m` in standalone display; the icons are drawn in code from the product's mark (`/app-icon/*`, `apple-icon`). `/sw.js` is registered only in production builds, with the scope `/m` (as is the manifest), so the full CRM's pages never pass through it.
3. **Nothing personal on the device.** The service worker caches exactly one file, the "No connection" page, and answers a page load from it only when the network fails. Pages, code and API answers come from the network and the browser's normal HTTP cache. There is no offline mode: orders and pay are read live, so a lost phone holds no customer list.
4. **Permissions decide the tabs.** Today and Orders need `orders.view`, New needs `orders.create`, Pay needs `commission.view_own` and a login that belongs to an agent. The pages check the same on the server and send a login elsewhere (its pay, or the full CRM) instead of showing an error. The API remains the authority.
5. **Sized for a phone.** An agent's Today screen covers the week; a login that sees every order sees today and tomorrow. At most 100 orders are drawn, with a link to the full Installs page for the rest.
6. **Sign-in returns to the app.** `/sign-in?to=phone` returns to `/m` after signing in, and an expired session inside the app sends there. Only the name `phone` is read, never a path, so the link cannot redirect to another site.

## Consequences

- An agent without a connection sees the "No connection" page and cannot read or book orders until it returns.
- The content security policy allows `worker-src 'self'` and `manifest-src 'self'`.
- Phones offer to install the app only over HTTPS (DEPLOYMENT.md step 8).
- Push notifications and offline booking would need data on the device; each needs a new decision.
