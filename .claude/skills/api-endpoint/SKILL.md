---
name: api-endpoint
description: Add or change a NestJS REST endpoint or domain module in this CRM. Use for work in api/ controllers, services, guards or packages/contracts.
---

# API endpoint

1. Check the API surface in `docs/CRM_PLAN.md` and "API conventions" in `CLAUDE.md`. Reuse an existing endpoint if one fits.
2. Define request and response zod schemas in `packages/contracts`.
3. Put business rules in `packages/domain` with unit tests.
4. Write the service: one transaction per multi-row write, with audit and outbox rows inside it.
5. Write a thin controller: permission guard, ownership check, schema validation, response mapping.
6. Apply what the endpoint needs:
   - List: cursor pagination, `limit` of at most 200, whitelisted filters and sorts.
   - PATCH: `If-Match` against `version`, 409 on mismatch. Never accept a status field.
   - Transition, payout or import commit: `Idempotency-Key`.
   - Personal data: mask for `data_entry` and `agent`; audit every unmask.
   - Auth or import: rate limit.
7. Return RFC 9457 errors with a stable `code`.
8. Run `pnpm docs:api` and check the changed page in `docs/api`.
9. Add e2e tests: success, invalid input, missing permission, and version conflict or idempotent replay where relevant.
