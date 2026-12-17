# ADR 0004: Agent pay is an append-only ledger

Status: accepted, 2026-12-17

## Context

The CRM tracked only what the provider pays the company per order. The owner wants to set what the company pays each agent and see, per agent and month, what was earned, taken back, paid and is still owed. The owner's answers on 2026-12-17, which may change:

- Each agent has an amount per product, with a default rate card for agents without their own.
- An order earns when it is installed, in the install month.
- A provider clawback takes the earned amount back in the month it is recorded.
- Payments to agents are recorded, and the balance carries from month to month.

## Decision

- `agent_rates` holds one amount per card (an agent, or `default`) and product from a start date. The rate for an order is the latest one in force on its install date: the agent's own, else the default. Setting a rate again for the same date replaces its amount; the audit log keeps the old one.
- `agent_ledger` is append-only, like `payout_events`. Each row has a kind (`earned`, `clawback`, `adjustment`, `payment`), a signed amount in cents and the first day of the month it counts in. A balance is the sum of the rows; nothing is stored as a running total.
- The worker posts `earned` and `clawback` rows from order history. Their key is `agent-pay:<kind>:<order id>`, and a CHECK enforces it, so an order earns once and is taken back once, also when several processes run.
- An earned amount never changes when a rate changes later. People correct it with an adjustment, which needs a reason.
- An order with a product that has no rate earns nothing until a rate exists, so an agent is never paid short without anyone noticing. The page lists these orders.
- The clawback answer lives in `BusinessPolicy.agentCommission.clawback` (`deduct` or `keep`), so it can change without a release.

## Consequences

- A month's figures can change after the month ends: an order that waited for a rate earns in its install month. The statement carries balances forward, so what is payable stays right.
- An order that is taken back and later counts as installed again does not earn a second time. An adjustment covers this rare case.
- Rate tiers by volume, add-on bonuses and separate renewal rates are not covered. They would be new kinds of rows or rules, not changes to existing rows.
