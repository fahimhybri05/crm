# AGENTS.md — Sales Orders CRM

Contract for any AI coding agent on this repository. All paths are relative to the repo root.

**Read `CLAUDE.md` first.** It is the single source of truth for stack, domain rules, conventions and current state, and it applies to every agent, not only Claude. If this file disagrees with it, follow `CLAUDE.md`.

## Project
Admin CRM tracking telecom sales from booking to install to commission payout. NestJS, Next.js, PostgreSQL or MySQL, Prisma and BullMQ in a pnpm monorepo. `docs/CRM_PLAN.md` is the product plan; ignore its Laravel references.

## Rules
* All code: `.agent/rules/general.md`
* API, worker and packages: `.agent/rules/backend.md`
* Admin UI: `.agent/rules/frontend.md`

## Task guides
Read the matching `.agent/skills/<name>/SKILL.md` before starting:

| Task | Guide |
| --- | --- |
| Schema change | `db-migration` |
| Endpoint or API module | `api-endpoint` |
| Admin UI | `admin-page` |
| Status, payout or reconciliation | `order-lifecycle` |
| Import or CSV analysis | `csv-import` |
| Completing a change | `finish-change` |

## Never
* Run database migrations. Write them; the user runs them.
* Hard-delete data, or edit event or audit rows.
* Commit, copy or send out anything from `resources/`. It contains customer personal data.
* Guess an unconfirmed business rule. Ask.
