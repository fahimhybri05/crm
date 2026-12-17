---
description: Senior-engineer review of the current branch diff against CRM standards
argument-hint: "[optional: path or area to focus]"
---

Review the current changes as a Senior Staff Engineer on a production enterprise CRM.

Scope: `git diff` against `main` (focus area, if given: $ARGUMENTS).

Enforce `CLAUDE.md`, `.claude/rules/general.md`, `.claude/rules/nestjs.md` and `.claude/rules/nextjs.md`.

Produce:

## Analysis
- Current issues, regression risks, performance concerns.

## Findings
- `path:line: <🔴|🟠|🟡>: <problem>. <fix>.` — grouped Data integrity / Backend / Frontend / Cross-cutting.

## Validation checklist
- [ ] TypeScript / build clean
- [ ] Lint clean
- [ ] Tests added and passing; `VERSION` and `CHANGELOG.md` updated
- [ ] Transactions, idempotency and audit events correct
- [ ] No personal data exposed
- [ ] No N+1 / leaks introduced
- [ ] Behavior, styling, UX, API contracts preserved
- [ ] Perf / memory / bundle impact acceptable

No praise. No scope creep. Flag anything that changes features, styling, UX, or API contracts not required by the task.
