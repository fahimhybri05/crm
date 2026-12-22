-- CreateTable
CREATE TABLE "ad_spend" (
    "id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "amount_cents" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'CAD',
    "note" TEXT,
    "live_key" VARCHAR(50),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ad_spend_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ad_spend_live_key_key" ON "ad_spend"("live_key");

-- CreateIndex
CREATE INDEX "ad_spend_source_id_idx" ON "ad_spend"("source_id");

-- CreateIndex
CREATE INDEX "ad_spend_month_idx" ON "ad_spend"("month");

-- AddForeignKey
ALTER TABLE "ad_spend" ADD CONSTRAINT "ad_spend_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "lead_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "ad_spend"
  ADD CONSTRAINT "ad_spend_amount_range" CHECK ("amount_cents" >= 0 AND "amount_cents" <= 1000000000),
  ADD CONSTRAINT "ad_spend_month_first_day" CHECK (EXTRACT(DAY FROM "month") = 1),
  ADD CONSTRAINT "ad_spend_version_positive" CHECK ("version" > 0);

CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "ad_spend" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES ('ad_spend.view'), ('ad_spend.manage')) AS p("permission")
WHERE r."code" IN ('super_admin', 'admin', 'finance')
ON CONFLICT DO NOTHING;
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'ad_spend.view' FROM "roles" r WHERE r."code" = 'auditor'
ON CONFLICT DO NOTHING;
