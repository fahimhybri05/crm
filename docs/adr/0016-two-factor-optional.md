# ADR 0016: Two-factor sign-in is each user's choice

Status: accepted, 2026-12-24. Owner's decision. Supersedes the "TOTP 2FA for Admin/Finance" line of CLAUDE.md and the spec's §13.1 default (G15: mandatory for Super Admin).

## Context

Until 0.31.0 the roles Super Admin, Admin and Finance required two-factor sign-in (`roles.requires_two_factor`). A user of those roles had to set it up at the first sign-in and could not turn it off (0.29.0 refused that with `409 two_factor_mandatory`). The owner asked that every user, admins included, can turn two-factor on and off.

## Decision

1. **No role requires two-factor by default.** Migration `20261224120000_two_factor_optional` sets `requires_two_factor` to false on every role, and the seed creates roles with it off.
2. **Each user decides on the Account page.** Turning it on works as before (scan the code, confirm a code, keep the recovery codes). Turning it off needs the password and a current code or a recovery code, signs out the user's other sessions, and is audited as `auth.two_factor_disabled`.
3. **The requirement per role stays as a switch.** A user with `users.manage` (Super Admin) can require it again for a role on the Users page ("Two-factor by role"), through `PUT /roles/:code/two-factor`. Each change is audited as `role.two_factor_changed` with the role and the old and new value. While a role requires it, its users without two-factor must set it up at their next request and cannot turn it off, as before.
4. **Users who already have two-factor keep it.** The migration changes no user. They can turn it off themselves.
5. **The migration's own change is recorded here and in the CHANGELOG, not in `audit_log`.** Every later change goes through the endpoint and is audited.

## Consequences

- A Super Admin account protected only by a password can change every setting, read all personal data and record payouts. A stolen or guessed password is then enough to take over the CRM. The sign-in lockout (ten failures) and argon2id hashing still apply. Turning the requirement back on for Super Admin is one switch.
- The guard order (auth, then 2FA, then permission) is unchanged; the 2FA step passes when the user has no two-factor and no role requires it.
- `docs/DEPLOYMENT.md` no longer says the first admin must set up two-factor.
- Rollback: switch the requirement back on for Super Admin, Admin and Finance on the Users page, or run `UPDATE roles SET requires_two_factor = true, version = version + 1 WHERE code IN ('super_admin','admin','finance');`.
