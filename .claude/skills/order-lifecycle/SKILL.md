---
name: order-lifecycle
description: Work on order service status, commission status, payout events or reconciliation rules R1-R8 in this CRM. Use whenever a change touches transitions, payouts, clawbacks, disputes or exceptions.
---

# Order lifecycle

Source of truth: "Domain rules" in `CLAUDE.md`, implemented in `packages/domain`.

1. Identify which machine changes: service or commission. Never merge them. Installing an order is what makes commission `expected`.
2. Ask the user before adding, removing or changing a transition, the legacy payout mapping or money handling.
3. Check "Unconfirmed business rules" in `CLAUDE.md`. Stop if the work depends on one.
4. Implement the rule as a pure function with typed results, with no I/O.
5. In one transaction: lock or version-check the order, validate the transition, insert the event, update the status projection, and write the audit and outbox rows.
6. Forced transitions require `orders.override`, a reason and an audit entry.
7. Corrections are new events. Never edit or delete an event.
8. Reconciliation must be idempotent: rerunning a rule must not open a duplicate exception.
9. Test every allowed transition, every refused one, retries, and date boundaries such as exactly 30 days.
