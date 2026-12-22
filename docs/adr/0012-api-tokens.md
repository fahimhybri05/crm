# ADR 0012: Read-only API tokens that act as their owner

Status: accepted, 2026-12-22.

## Context

The client's spec (`docs/NEW_PLAN.MD`, Phase 3) lists a public API with tokens, so other systems (accounting, a reporting tool) can read from the CRM without a person signing in. Until now every non-public request needed a session cookie, with two-factor for the roles that require it. The owner chose on 2026-12-22 (M8b, 0.22.0): tokens only read, a new permission `api_tokens.manage` (Super Admin only at first) creates them, every token has an expiry of at most a year, and scopes are chosen per area.

## Decision

1. **A token belongs to one user and acts as that user.** On every request the CRM works out the owner's permissions and order scope afresh (`accessOf`, the same code as a session), then keeps only the permissions the token's scopes grant (`apiTokenPermissions` in `packages/domain`). A token never does more than its owner may do at that moment; a role change or a narrower scope applies to it at once, and a token pauses while its owner lacks `api_tokens.manage` or must change a password.
2a. **Signs of takeover revoke, not pause.** When an administrator deactivates a user or resets the user's sign-in, the same transaction revokes every live token of that user (audited as `api_token.revoked` with the reason). Otherwise tokens made by an intruder would work again once the account is restored. A user changing their own password keeps their tokens: it is not a sign of takeover, and revoking would break the systems that use them.
2. **Scopes are areas, mapped to read permissions** (`API_TOKEN_SCOPE_PERMISSIONS`): orders, customers, leads, commission, reports, contact details. No scope grants a permission that writes.
3. **Tokens only read.** The guard lets a token call an endpoint only when its method is GET and its permission is one the token holds, or when it is one of the two reveals of contact details (`API_TOKEN_REVEAL_PATHS`), each a POST only because it writes its audit entry. The reveals are listed by path, so a later POST sharing their permission stays closed; a test over every contract checks this. An endpoint without a permission (the session, your own settings, sign-in) is never open to a token, so a token cannot create a token, change a password or read who is signed in. This is one rule in one place (`apiTokenMayCall`), not a flag on each endpoint, so a new endpoint is closed to tokens unless it reads under a permission some scope grants.
4. **The header decides.** A request with an `Authorization` header is judged by its token alone; a session cookie on the same request counts for nothing. A missing, unknown, expired or revoked token answers `401 not_signed_in`; a call outside the token's reach answers `403 forbidden`. Two-factor does not apply to a token's requests: the token was made in a full sign-in, two-factor included, and is a secret of its own.
5. **Only a hash is kept.** A token is `crm_` and 43 random base64url characters (256 bits). The CRM keeps its SHA-256 and a hint (`crm_…` and the last four characters) and shows the token once, in the answer that creates it. The prefix lets secret scanners recognise a leaked token.
6. **Tokens end.** Every token has an expiry of 30, 90 or 365 days. Revoking is immediate, idempotent and audited; a row is never deleted (`no_hard_delete`). `last_used_at` is written at most once a minute.
7. **What a token does is traceable.** Audit entries written during a token's request carry `apiTokenId` in their diff, beside the owner as actor; creating and revoking are audited as `api_token.created` and `api_token.revoked`.

## Consequences

- Personal data stays masked in every answer, as for a person; a system that needs a phone number reveals it record by record, each reveal audited, and only with the contact details scope. A token cannot search customers or leads by phone number or email: that would test numbers one by one without the audit a reveal writes.
- A token holder may export what its owner may export, within its scopes: the reports scope includes `reports.export`.
- Writing through the API, webhooks, or tokens for a service account that is not a person are not built. Each would extend this ADR: writes need per-endpoint idempotency rules for tokens and a review of each endpoint's side effects.
- Requests with a token are rate limited like any other request per client address; there is no per-token limit yet.
