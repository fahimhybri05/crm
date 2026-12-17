---
paths:
  - "api/**"
  - "packages/**"
---

# NestJS / Prisma Standards

Contracts, domain rules and DB conventions are in `CLAUDE.md`. This file covers how to write the code.

## Architecture
* Controllers stay thin: parse, authorize, delegate, map the response. No business logic.
* Services orchestrate use cases and own the transaction. Business rules live in `packages/domain`.
* `packages/domain` is pure TypeScript: no NestJS, Prisma or I/O imports.
* One module per domain. A module uses another module's exported service, never its tables.
* Worker processors are thin too: validate the payload, call a service, handle retries.

## Validation
* Define zod schemas in `packages/contracts` and infer types from them. Do not hand-write duplicate DTOs.
* Validate job payloads as well as HTTP input.

## Prisma
* Prevent N+1: use deliberate `select` / `include`, never a query inside a loop.
* Code must run on PostgreSQL and MySQL. Avoid raw SQL; if needed, test it on both.
* Select only the columns needed; never return Prisma models directly from a controller.
* Pass the transaction client (`tx`) through every call inside `$transaction`. No network calls inside a transaction.
* Filter out `deleted_at` rows by default.
* Index columns used in WHERE / JOIN / ORDER BY. Optimize the query before adding a cache.
* Write migration files as needed. Never run `pnpm db:migrate`, `pnpm db:deploy` or `prisma migrate reset`; the user runs migrations themselves.

## Tests
* Domain logic: unit tests covering allowed and refused transitions.
* Endpoints: e2e tests covering success, validation failure, permission refusal and version conflict.
