# ADR 0008: Commission is a table of append-only lines, in two layers

Status: accepted, 2026-12-21. Supersedes the rate and earning parts of ADR 0004; its ledger stays for payments, adjustments and rows posted before this release.

## Context

The client's spec (`docs/NEW_PLAN.MD` §7 and §11) adds the dealer's side of commission: the provider pays the dealer per product at a tier set by the month's install count, and the dealer pays each agent from the agent's own rate card, per lead source, with a monthly multiplier. Reports must show what the dealer earns, what agents earn and what the dealer keeps, and every figure must be explainable months later.

ADR 0004 posted one `earned` ledger row per order at the agent's rate, and waited when a rate was missing. It had no dealer layer, no source rates, no tiers and no way to reprice a month.

The owner's answers on 2026-12-21, which may change:

- A product without a rate earns a $0 line flagged "rate missing". A rate set later does not change it until someone recalculates the month, after a preview of every change.
- Cancelling an installed order voids its lines while the month is open, and claws them back in the current month once it is closed. Whether the agent's line follows is the existing setting `agentCommission.clawback`; with `keep`, only the dealer's line is reversed.
- Installs before a start date (`commission.startsOn`, default: the day this release first runs) get no lines unless their month is recalculated.

## Decision

1. **One table, `commission_lines`, for both layers.** Each line is one order line in one layer (`dealer` or `agent`) in one month, with the rate, tier, multiplier, policy version and rate card entry it was priced with. Lines are never updated or deleted (database triggers). A change is written as a reversal (`void` in an open month, `clawback` in the current month once the line's month is closed) that points at the line it cancels, plus a new `earn` line. A line can be reversed once (unique `reverses_line_id`).
2. **Desired state, then a diff.** `packages/domain/src/commission.ts` works out the lines an order should have from its install date, lines, agent, source, the rate cards, product modes, tier and multipliers, and compares them with the active lines. Only a difference writes anything, so a repeated run changes nothing. The rate is not part of a line's identity, so a new rate never reprices a written line by itself; the tier and the multiplier are, so a tier or multiplier change reprices the month.
3. **Rates are versioned entries.** `rate_card_entries` holds a card (`agent:<id>` or `tier:<n>`), a product, a source or "any", an amount (null clears it) and the date it starts. An agent line uses the source rate, else the any-source rate; a product may take the rate of another product (one level, no chains) or a flat amount.
4. **The worker keeps lines in step.** An order whose `version` moved past `commission_synced_version` is synced in its own transaction, claimed through `commission_rev` without touching `updated_at`. Each pass also checks every open month for a tier change, including one caused by a new policy version, and reprices flagged months (`commission_periods.needs_sync`).
5. **Agent pay reads both sources.** Balances and statements add agent lines (`earn` and `void` as earned, `clawback` as taken back) to the ledger. The agent rate endpoints of ADR 0004 are removed; `agent_rates` is no longer read and was dropped in 0.25.0. The ledger (`agent_ledger`) stays: payments and adjustments are still recorded there, and pay posted before the engine is read from it.

## Consequences

- Every amount can be traced to the rate entry, tier, multiplier and policy version that produced it, and history never changes without an audited recalculation.
- A month with many changes writes many rows. That is accepted: a dealer writes a few hundred orders a month.

## Addendum, 0.14.0 (2026-12-21): month close, payouts and review fixes

Owner's answers: any month may be closed, including the current one; a month payout and the free-form "Record payment" both reduce one balance; one payout per agent and month, whose amount may differ from what is owed (the variance is shown); a disconnected order keeps earning, and money goes back only on a provider clawback.

6. **Two months per line.** `month` is the month a line counts in; `earned_month` is the install month it was earned for, when that differs. A line for a closed install month counts in the adjustment month: the current month, or the first open month after it. The engine identifies lines by the install month, so a landed line is stable.
7. **Closing a month** first brings every order of the month up to date, one transaction per order as the worker does, so no order stays locked for the whole close. A short transaction then locks the month's row, refuses if an order changed meanwhile or a dealer line is off the tier, freezes the tier (`final_tier`) and records who closed it. Reopening is refused while any payout of the month is marked paid, and unfreezes the tier. Marking a payout locks the month's row too, so a reopen and a payout of one month never both commit.
8. **Payouts** (`agent_payouts`) need a closed month. Each stores what was owed then and a snapshot of the month's agent lines. A payout counts as a payment in the month it was paid. Unmarking keeps the row with a reason (soft delete); a live key makes one payout per agent and month unique on both databases. Multipliers use the same live-key pattern.
9. **Review fixes.** A replaced line keeps the rate it was written with unless the month is recalculated, so a $0 line is never priced without a preview. A month's tier uses the policy in force at the end of that month, and its lines record that version. Orders paid on the old ledger get no agent lines while that pay stands, and the old clawback is written when they stop earning. Changing whether an agent earns a payout reprices the agent's open months. Recalculation needs `commission.view_dealer` and writes only exactly what was previewed.
10. **A closed month is closed in the database too.** A trigger refuses any commission line whose month is closed. It reads the month with a locking read, so it waits for a close in progress and sees its outcome. The engine also checks the months it writes into inside its transaction; when a month was closed after its pass began, it writes nothing and the order is synced again with fresh months, landing in the adjustment month.
11. **Payout setting in closed months.** Whether an agent earns a payout follows the setting while the install month is open. Once the month is closed, an agent who already has lines on the order keeps the standing they had then, so changing the setting reprices no closed month. A newly credited agent follows the setting now.
12. **Recalculating month X** reprices only lines earned for X. Lines of a closed month that landed in X keep their rates.
13. **Old ledger.** An order the old poster paid (an `earned` row) stays on the old ledger for good, even after that pay was taken back, because the old poster never paid an order twice.
14. **Cancelling an installed order** (a forced correction) moves its commission status from expected to void, as a system step in the same transaction. A user still cannot make that step by hand, and a paid commission stays paid for reconciliation rule R2 to flag. Owner's decision, 2026-12-21.

## Addendum, 0.29.0 (2026-12-23): amounts typed per order line

Mobile plans have no fixed product value (spec §17 G10). The owner approved on 2026-12-23 that their commission is typed per order line:

- A fourth product mode, `manual`. Its lines take the agent and dealer amounts from `order_lines.agent_amount_cents` and `dealer_amount_cents`, typed by a user with `commission.rates`. An amount not typed yet earns $0, flagged `rate_missing`, as any rate not set. Whether an amount is for the whole line or per unit, and whether the month's multiplier applies to the agent amount, are business rules (`BusinessPolicy.commission.manualAmounts`, default: whole line, multiplier applies). The dealer tier does not apply.
- Each line written from such an amount is marked `commission_lines.manual`. Typing a new amount moves the order's version, so the worker reprices the order: a manual line whose amount changed is replaced (voided in an open month, taken back in the adjustment month when closed). Rate card changes still reprice nothing by themselves, and switching a product's mode does not reprice written lines either. A line written from a card before the switch keeps its card price, also when it is replaced for another reason from the same card, until an amount is typed; that typed amount then replaces it. A line read from another card (a dealer tier change) or repriced by "Recalculate month" has no card price to keep, so it waits at $0, rate not set. A typed dealer amount is left out of the tier part of the identity, so a tier change does not replace it; a change of the amount itself, including one from the rule "per line or per unit", does. A product switched back to card prices never carries a typed amount over: its card is read again.
- No product may take its rate from a `manual` product (`same_as_product`), since there is no card rate to copy.
- `order_lines.detail` holds the plan name; it is informational and plays no part in commission. It is blanked when the customer's personal data is purged, since it is free text. It is entered when the order is created; editing it later is not built yet.
- Two different keys on purpose: the new-order form offers the plan name for products of category `mobile`, while the amounts follow the product's commission mode `manual`. A mobile product priced from a card therefore still gets a plan name, and a non-mobile product can take typed amounts.
