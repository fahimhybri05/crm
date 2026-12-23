-- Read a confirmed agreement again (spec §6.3 rule 7). Additive: older code ignores both columns.
ALTER TABLE "agreement_items" ADD COLUMN "reread_requested_at" TIMESTAMPTZ(3),
ADD COLUMN "reread_error" VARCHAR(500);

CREATE INDEX "agreement_items_reread_requested_at_idx" ON "agreement_items"("reread_requested_at");

-- Raw agreement text and re-reading start with the Super Admin only.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'agreements.inspect' FROM "roles" r WHERE r."code" = 'super_admin'
ON CONFLICT DO NOTHING;

-- Order list sorted by install date (0.29.0). The orders table is small enough to index in place.
CREATE INDEX "orders_install_date_id_idx" ON "orders"("install_date", "id");
