---
paths:
  - "admin/**"
---

# Next.js Admin Standards

Frontend conventions are in `CLAUDE.md`. This file covers how to write the code.

## Components
* Server Components by default. Put `"use client"` on the smallest interactive leaf.
* Keep components small; move reusable logic into hooks or `packages/domain`.
* Use shadcn/ui for primitives. Do not mix in another UI library.
* Use theme tokens, never hard-coded colors. Support dark mode.
* Every control has a label and works with the keyboard.

## Data
* Use TanStack Query for client-side server state. Do not copy it into local state or fetch in `useEffect`.
* Use stable, typed query keys. Invalidate only the affected keys after a mutation.
* Send `If-Match` on PATCH and handle 409 by prompting the user to reload.
* Send an `Idempotency-Key` on transitions, payout events and import commits; reuse the key when retrying.

## Tables
* Reuse one shared TanStack Table component for every list view.
* Pagination, sorting and filtering run on the server. Virtualize long lists.
* Memoize column definitions; keep cell renderers light.

## Charts
* Use Apache ECharts (https://echarts.apache.org) for every chart. Do not add another chart library.
* Wrap it in one shared client component that owns init, resize and `dispose()` on unmount. Pages pass typed options.
* Import from `echarts/core` and register only the charts, components and renderer in use. Load the wrapper lazily.
* Take colors from the theme tokens and support dark mode. Enable the `aria` option.
* Aggregate on the server; never send raw orders to the browser to be counted.

## Types
* Take types from `packages/contracts`. No `any`.
