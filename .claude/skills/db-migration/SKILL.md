---
name: db-migration
description: Author a Prisma schema change for PostgreSQL and MySQL for this CRM. Use when adding or changing tables, columns, enums, indexes, constraints or triggers, or planning a backfill.
---

# Database migration

Write the migration; never apply it. The user runs `pnpm db:migrate` and `pnpm db:deploy`.

1. Read "Database conventions" in `CLAUDE.md` and the entity in `docs/CRM_PLAN.md`.
2. Classify the change. Stop and ask first if it drops or rewrites data, changes a state machine, or affects money.
3. Edit `packages/db/prisma/postgresql/schema.prisma`, the only schema to edit, then run `pnpm --filter @crm/db generate` to update the MySQL version. Include the standard columns, and use `bigint` cents for money, `timestamptz` for instants and `date` for business dates.
4. Create a migration with the same name in both `prisma/postgresql/migrations` and `prisma/mysql/migrations`. In MySQL files, replace `utf8mb4_unicode_ci` with `utf8mb4_bin`, rebuild partial indexes as single-expression unique indexes, and write one trigger per operation with its body inside `BEGIN ... END`, or backups cannot be restored. Run the `packages/db` tests; they check both. Generate SQL with `prisma migrate diff --script` where possible. Add by hand what Prisma cannot express: CHECKs, triggers, expression indexes, grants. Declare partial indexes in the schema with `where: raw(...)`, written the way Postgres stores it (`= ANY (ARRAY[...])`, not `IN`), or every later migration rebuilds them. Attach `append_only` or `no_hard_delete` to each new table.
5. Keep it backward compatible:
   - Expand: add nullable columns or new tables; the old code must still work.
   - Migrate: backfill in a batched, resumable job, not in the migration file.
   - Contract: drop the old column in a later release.
6. Check locking. A failed MySQL migration can be half applied, so keep each one small. On PostgreSQL, build indexes on large tables with `CREATE INDEX CONCURRENTLY`, alone in its own migration. Add constraints as `NOT VALID`, then validate separately.
7. Event and audit tables stay append-only: no UPDATE or DELETE grants.
8. Update zod contracts, seed data and tests. Write the rollback plan.

Hand over the migration path, its SQL, lock risk, rollback plan and the command the user must run.
