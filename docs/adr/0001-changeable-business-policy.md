# ADR 0001: Business decisions are versioned policy

Status: accepted, 2026-12-15

## Context

The owner's answers on agent credit, required contact details, duplicate accounts and payout meanings are provisional. Some are still unknown. They will change after orders already exist.

## Decision

- Every changeable decision is a field in `BusinessPolicy` (`packages/domain/src/policy.ts`), validated with zod.
- Policies are stored in `policy_versions`. Each row has an effective date and a reason, and cannot be edited. A change adds a version.
- Every service and payout event records the policy version that applied.
- Domain functions receive the policy as an argument. They never read a global setting.
- The database enforces only rules that hold under every policy, such as append-only history. "One order per account" is a policy, so the service checks it while holding a lock on the account row.
- State machine transitions are code, not policy. Changing one needs the owner's approval and a release.

## How to change things

| Change | What it takes |
| --- | --- |
| Choose another existing option, such as phone only | A new policy version; no release |
| Correct a legacy payout meaning or a time limit | A new policy version; no release |
| Add an agent, source, product or alias | A data row; no release |
| Add a new option to a decision | Extend the enum, handle it where TypeScript reports a missing case, add tests |
| Add a new policy field | Give it a zod default, so stored versions still load |
| Add a reconciliation rule | One entry in `RULES` in `reconciliation.ts` |
| Add a feature | A new module and tables; existing events stay as they are |

## Consequences

Past orders stay explainable after a decision changes. Applying a new policy to old orders is a separate, deliberate job that writes new events.
