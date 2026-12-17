# ADR 0003: Phase 1 runs on the database alone

Status: accepted, 2026-12-15

## Context

The target stack names Redis with BullMQ, Meilisearch, S3 storage and an outbox relay. Docker is not used yet, and the business has a few hundred orders a month. Each extra service must be installed, secured, backed up and watched on the server.

## Decision

| Need | Phase 1 | Add the larger tool when |
| --- | --- | --- |
| Background jobs | The worker checks the database every 2 seconds. Imports are claimed with a lock that expires. Nightly jobs are rows in `job_runs`, with 5 attempts and growing waits | Jobs need many workers or sub-second starts |
| Import files | Parsed rows are stored in `import_rows`; the file itself is not kept | Documents such as agreement PDFs are stored |
| Search | Indexed database queries | Search is slow, or must forgive spelling mistakes |
| Sessions | Rows in the database, so one can be ended at once | Not needed |
| Rate limits | Memory of the single API process | A second API process runs |
| Outbox | The table exists, but nothing uses it | A side effect leaves the database, such as email or search |

Other choices made here:

- **Contracts.** `packages/contracts` describes each endpoint once. The API validates with it, the admin gets its types from it, and `docs/api` is generated from it. A test fails when those pages are out of date.
- **Next.js 16** instead of 15, because support for 15 has ended.
- **One address.** The browser calls `/api` on the admin's own domain. Nginx routes it in production; the admin passes it on in development. No cross-origin access is needed.
- **UI primitives** follow the shadcn/ui pattern on Radix, kept in `admin/src/components/ui`.
- **Fastify is pinned** to the version that NestJS uses. Two copies have incompatible types.

## Consequences

One server needs only Node, Nginx and a database, and a database backup holds everything. Only one API process may run for now. The worker adds a small constant load from its checks.
