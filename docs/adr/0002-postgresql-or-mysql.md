# ADR 0002: PostgreSQL or MySQL, chosen per deployment

Status: accepted, 2026-12-15

## Context

The owner wants to choose the database in `.env` before deploying. A deployment uses one database; it does not switch after it holds data. Prisma fixes the database type when its client is generated, so one client cannot serve both.

## Decision

- The scheme of `DATABASE_URL` (`postgresql://` or `mysql://`) selects the client, schema and migrations. There is no second setting to keep in step.
- `prisma/postgresql/schema.prisma` is the only schema to edit. `pnpm --filter @crm/db generate` writes the MySQL version. It stops with an error if it meets a PostgreSQL feature it knows has no translation.
- Each database has its own migration folder. Every schema change adds a migration to both, with the same name.
- One test suite runs against real PostgreSQL 16 and MySQL 8.4, and checks that migrations match the schema.
- The shared `PrismaClient` type is the MySQL one, the narrower of the two, so PostgreSQL-only calls do not compile.
- Both run at `READ COMMITTED`, because their defaults differ.

MariaDB is not supported: it lacks expression indexes.

## Differences handled

| Topic | PostgreSQL | MySQL |
| --- | --- | --- |
| Unique rule on some rows only | Partial index | Unique index on an expression that is NULL otherwise |
| Text comparison | Exact | `utf8mb4_bin`, so also exact. New tables must use it; Prisma writes `utf8mb4_unicode_ci` by default |
| Append-only history | Trigger, includes `TRUNCATE` | Trigger, but `TRUNCATE` bypasses it. Remove `DROP` from the app user |
| Failed migration | Rolled back whole | May be half applied. Back up first |
| Short text | Unlimited | 191 characters unless `@db.Text` or `@db.VarChar(n)` is set |

## Consequences

Every schema change costs two migrations. Raw SQL must run on both or be split by `databaseProvider()`. Row-level security, full-text search and JSON operators differ, so avoid them in application code. Moving live data between databases needs a separate export and import.
