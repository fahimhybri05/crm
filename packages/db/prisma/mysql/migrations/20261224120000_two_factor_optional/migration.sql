-- Two-factor sign-in becomes each user's own choice (owner's decision of 2026-12-24, ADR 0016).
-- No role requires it any more; a Super Admin can require it again per role on the Users page.
-- Users who turned it on keep it on until they turn it off themselves.
UPDATE `roles` SET `requires_two_factor` = false, `version` = `version` + 1, `updated_at` = CURRENT_TIMESTAMP(3)
WHERE `requires_two_factor` = true;
