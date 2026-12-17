# Sales Orders CRM

Tracks telecom sales from booking to install to commission payout. Engineering rules are in `CLAUDE.md`, and the build plan is in `docs/IMPLEMENTATION_PLAN.md`.

## Start here

| Need | Read |
| --- | --- |
| Put it on a server | [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Use the API | [docs/api/README.md](docs/api/README.md) |
| Why it is built this way | [docs/adr](docs/adr) |

## Develop

Requires pnpm 12. It downloads the right Node version for this project. Docker is not needed.

```bash
pnpm i
cp .env.example .env      # fill in DATABASE_URL and APP_SECRET
pnpm build
pnpm db:deploy            # create the tables
pnpm db:seed              # roles, agents, sources, products, first business rules
pnpm create-admin you@example.com "Your Name"
pnpm dev                  # admin on http://localhost:3000, API on port 4000
./run.sh                  # or: build and run all three as in production; Ctrl+C stops them
```

`DATABASE_URL` selects PostgreSQL 16+ or MySQL 8.4. The deployment guide shows how to create either database.

## Check

```bash
pnpm lint && pnpm typecheck
pnpm test         # starts temporary PostgreSQL and MySQL servers by itself
pnpm test:e2e     # runs the whole CRM in Chrome; E2E_DATABASE=mysql uses MySQL
pnpm docs:api     # rewrites docs/api after a change to packages/contracts
```

Tests never use your database. The first run downloads MySQL 8.4.

## Folders

| Folder | Contents |
| --- | --- |
| `api` | NestJS API and background worker |
| `admin` | Next.js admin panel |
| `website` | Public website (later) |
| `packages/contracts` | Every endpoint with its request and response |
| `packages/domain` | Business rules with no I/O: lifecycles, policy, normalizers, reconciliation |
| `packages/db` | Prisma schema, migrations, client, seed data, backup |
| `infra` | systemd and Nginx files |
