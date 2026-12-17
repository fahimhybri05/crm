---
name: finish-change
description: Run the completion checklist for a code change in this CRM - checks, tests, version bump and changelog. Use before calling a code change done or preparing a commit or PR.
---

# Finish a change

1. Review the diff. Remove dead code, stubs, debug output and unrelated edits.
2. Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build`. Run `pnpm test:e2e` if the API, DB or worker changed. If a script does not exist, say so; do not report it as passed.
3. Confirm no personal data, secrets or files from `resources/` are included.
4. For code changes, bump `VERSION` using SemVer, mirror it in each app's `package.json`, and add a `CHANGELOG.md` entry. Docs and AI config changes need no bump.
5. Run `pnpm docs:api` if a contract changed. Update `docs/DEPLOYMENT.md`, `.env.example` and `infra/` if a setting, service or deployment step changed.
6. Add an ADR in `docs/adr/` if the architecture changed.
7. For a migration, include the backup step, rollback plan and the command the user must run.
8. Report what changed, the check results, and anything skipped. Commit or push only when asked.
