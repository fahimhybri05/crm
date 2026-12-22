# ADR 0011: Email notifications go through the outbox, with recipients chosen at send time

Status: accepted, 2026-12-22.

## Context

The client's spec (`docs/NEW_PLAN.MD` §15, Phase 2, item 2; open question Q5) asks for notifications: a new lead, an install-tomorrow reminder as a daily digest, status-change alerts, and a payout-paid notice to agents, by email first. SMS and WhatsApp are optional and later. ADR 0010 added the outbox relay and an SMTP sender for the new-lead email. The owner chose on 2026-12-22 to build M7 in parts, notifications first (M7a, 0.18.0).

## Decision

1. **Five kinds**, `NotificationKind` in `packages/domain`: `install_digest`, `status_changed`, `payout_paid`, `lead_assigned` and `lead_created`. Which kinds can reach a user follows from what the user may see (`notificationKindsFor`), never from role names:
   - `install_digest`: `orders.view`; the orders in the user's own scope.
   - `status_changed`: `orders.view` with a scope narrower than every order. It goes to the order's agent login and its assigned employee; someone who sees every order would otherwise get every change.
   - `payout_paid`: an agent login with `commission.view_own`.
   - `lead_assigned`: `leads.view`.
   - `lead_created`: `users.manage`, and only when Website settings name no other recipients (ADR 0010 item 7).
2. **Each kind has a default in Business rules** (`BusinessPolicy.notifications.emailDefaults`); every kind starts on, and the owner may switch a kind off by default, for example the install digest for users who see every order. A user switches a kind on or off on Your account; the choice is a row in `notification_preferences` (soft delete only, audited as `notifications.changed`) and always wins over the default. A stored choice for a kind the user can no longer receive is ignored.
3. **The event writes a message, the relay picks the recipients.** The transaction that causes a notice writes an outbox message holding record ids only (topics `notify.status_changed`, `notify.payout_paid`, `notify.lead_assigned`, `notify.install_digest`). When the relay sends it, it reads the record again and works out who receives it. A user switched off, deactivated, unassigned or moved off the order in the meantime gets nothing; an unmarked payout or a lead given to someone else is skipped with the reason in the outbox list.
4. **Only people's changes, one at a time, notify.** Status events with origin `user` write a notice; imports, system steps and bulk changes do not, or one action would send hundreds. The people on orders changed in bulk see the change in the CRM. The person who made a change is never told of it, and taking a lead yourself sends nothing.
5. **The digest** is queued once per business date, at the first worker pass from `BusinessPolicy.notifications.installDigestHour` (business time, default 17:00), by the daily job `install-digest`. It queues one message per user with open orders installing the next day, all in one transaction, counting tomorrow's orders once per agent and per assigned employee. A user whose digest for that date was already queued that business day is skipped, so a retry after a commit never queues twice. The list is read again when sent; an empty list is skipped.
6. **One email per recipient**, so no user sees another's address.
7. **No personal data in email.** Emails say what happened and link to the CRM: order numbers, product names, agent codes, status names, amounts for the agent's own payout. Never a customer's name, phone, email or address, and never a lead's name. A lead's service is shown only when it is a code from the lead form; free text typed in the CRM is left out.

## Consequences

- Delivery is at least once, as for every outbox message: a worker stopped between sending and recording may send an email twice.
- Adding SMS or WhatsApp is a new sender behind the same kinds and choices, with a channel column on `notification_preferences`.
- Tests pass a mailer that keeps the messages (`createApp(config, { mailer })`); production builds it from the SMTP settings.
