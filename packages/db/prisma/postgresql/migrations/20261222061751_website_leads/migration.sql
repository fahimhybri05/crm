-- CreateEnum
CREATE TYPE "outbox_status" AS ENUM ('pending', 'sent', 'skipped', 'failed');

-- CreateEnum
CREATE TYPE "lead_stage" AS ENUM ('new', 'working', 'converted', 'closed');

-- CreateEnum
CREATE TYPE "lead_channel" AS ENUM ('website', 'manual');

-- CreateEnum
CREATE TYPE "plan_category" AS ENUM ('internet', 'tv', 'bundle', 'business_internet', 'home_internet_5g', 'mobile', 'home_phone');

-- AlterTable
ALTER TABLE "outbox" ADD COLUMN     "last_error" TEXT,
ADD COLUMN     "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "status" "outbox_status" NOT NULL DEFAULT 'pending';

-- AlterTable
ALTER TABLE "user_access" ADD COLUMN     "can_view_leads" BOOLEAN;

-- CreateTable
CREATE TABLE "lead_statuses" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "stage" "lead_stage" NOT NULL,
    "default_for" "lead_stage",
    "tone" "status_tone" NOT NULL DEFAULT 'neutral',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "lead_statuses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leads" (
    "id" UUID NOT NULL,
    "channel" "lead_channel" NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "address" TEXT,
    "postal_code" TEXT,
    "service_interest" TEXT,
    "message" TEXT,
    "search_text" TEXT NOT NULL,
    "source_page" TEXT,
    "utm_source" TEXT,
    "utm_medium" TEXT,
    "utm_campaign" TEXT,
    "utm_term" TEXT,
    "utm_content" TEXT,
    "referrer" TEXT,
    "consent_text" TEXT,
    "consent_at" TIMESTAMPTZ(3),
    "status_id" UUID NOT NULL,
    "assigned_user_id" UUID,
    "follow_up_on" DATE,
    "converted_order_id" UUID,
    "converted_at" TIMESTAMPTZ(3),
    "duplicate_of_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_notes" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "lead_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_plans" (
    "id" UUID NOT NULL,
    "category" "plan_category" NOT NULL,
    "name" TEXT NOT NULL,
    "label" TEXT,
    "currency" CHAR(3) NOT NULL DEFAULT 'CAD',
    "monthly_price_cents" BIGINT NOT NULL,
    "promo_price_cents" BIGINT,
    "promo_ends_on" DATE,
    "features" JSONB NOT NULL,
    "badge" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "valid_until" DATE,
    "product_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "pricing_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site_settings_versions" (
    "version" INTEGER NOT NULL,
    "settings" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "site_settings_versions_pkey" PRIMARY KEY ("version")
);

-- CreateIndex
CREATE UNIQUE INDEX "lead_statuses_code_key" ON "lead_statuses"("code");

-- CreateIndex
CREATE UNIQUE INDEX "lead_statuses_default_for_key" ON "lead_statuses"("default_for");

-- CreateIndex
CREATE INDEX "lead_statuses_stage_idx" ON "lead_statuses"("stage");

-- CreateIndex
CREATE UNIQUE INDEX "leads_converted_order_id_key" ON "leads"("converted_order_id");

-- CreateIndex
CREATE INDEX "leads_status_id_idx" ON "leads"("status_id");

-- CreateIndex
CREATE INDEX "leads_assigned_user_id_idx" ON "leads"("assigned_user_id");

-- CreateIndex
CREATE INDEX "leads_duplicate_of_id_idx" ON "leads"("duplicate_of_id");

-- CreateIndex
CREATE INDEX "leads_phone_created_at_idx" ON "leads"("phone", "created_at");

-- CreateIndex
CREATE INDEX "leads_email_created_at_idx" ON "leads"("email", "created_at");

-- CreateIndex
CREATE INDEX "leads_follow_up_on_idx" ON "leads"("follow_up_on");

-- CreateIndex
CREATE INDEX "leads_created_at_idx" ON "leads"("created_at");

-- CreateIndex
CREATE INDEX "lead_notes_lead_id_created_at_idx" ON "lead_notes"("lead_id", "created_at");

-- CreateIndex
CREATE INDEX "lead_notes_created_by_idx" ON "lead_notes"("created_by");

-- CreateIndex
CREATE INDEX "pricing_plans_category_sort_order_idx" ON "pricing_plans"("category", "sort_order");

-- CreateIndex
CREATE INDEX "pricing_plans_product_id_idx" ON "pricing_plans"("product_id");

-- CreateIndex
CREATE INDEX "outbox_status_next_attempt_at_idx" ON "outbox"("status", "next_attempt_at");

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_status_id_fkey" FOREIGN KEY ("status_id") REFERENCES "lead_statuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_assigned_user_id_fkey" FOREIGN KEY ("assigned_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_converted_order_id_fkey" FOREIGN KEY ("converted_order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_duplicate_of_id_fkey" FOREIGN KEY ("duplicate_of_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_notes" ADD CONSTRAINT "lead_notes_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_notes" ADD CONSTRAINT "lead_notes_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_plans" ADD CONSTRAINT "pricing_plans_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- Invariants the application also enforces.
ALTER TABLE "leads"
  ADD CONSTRAINT "leads_phone_is_e164" CHECK ("phone" ~ '^\+[1-9][0-9]{6,14}$'),
  ADD CONSTRAINT "leads_email_lowercase" CHECK ("email" IS NULL OR "email" = lower("email")),
  ADD CONSTRAINT "leads_converted_together" CHECK (("converted_order_id" IS NULL) = ("converted_at" IS NULL)),
  ADD CONSTRAINT "leads_not_own_duplicate" CHECK ("duplicate_of_id" IS NULL OR "duplicate_of_id" <> "id");
ALTER TABLE "pricing_plans"
  ADD CONSTRAINT "pricing_plans_price_not_negative" CHECK ("monthly_price_cents" >= 0),
  ADD CONSTRAINT "pricing_plans_promo_not_negative" CHECK ("promo_price_cents" IS NULL OR "promo_price_cents" >= 0),
  ADD CONSTRAINT "pricing_plans_currency_code" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "site_settings_versions"
  ADD CONSTRAINT "site_settings_versions_positive" CHECK ("version" > 0);
ALTER TABLE "outbox"
  ADD CONSTRAINT "outbox_attempts_not_negative" CHECK ("attempts" >= 0);

CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "lead_statuses" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "leads" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "pricing_plans" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "lead_notes" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "site_settings_versions" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- The starting lead statuses (spec §9.2) and the source of converted website leads.
INSERT INTO "lead_statuses" ("id", "code", "name", "stage", "default_for", "tone", "sort_order", "active", "updated_at", "created_by") VALUES
  ('019b4500-0000-7000-8000-000000000001', 'new', 'New', 'new', 'new', 'warning', 10, true, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b4500-0000-7000-8000-000000000002', 'contacted', 'Contacted', 'working', 'working', 'neutral', 20, true, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b4500-0000-7000-8000-000000000003', 'follow_up', 'Follow up', 'working', NULL, 'neutral', 30, true, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b4500-0000-7000-8000-000000000004', 'converted', 'Converted', 'converted', 'converted', 'good', 40, true, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b4500-0000-7000-8000-000000000005', 'not_qualified', 'Not qualified', 'closed', 'closed', 'critical', 50, true, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b4500-0000-7000-8000-000000000006', 'not_interested', 'Not interested', 'closed', NULL, 'critical', 60, true, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001')
ON CONFLICT DO NOTHING;
INSERT INTO "lead_sources" ("id", "code", "name", "active", "updated_at", "created_by") VALUES
  ('019b4500-0000-7000-8000-000000000101', 'WEBSITE', 'Website', true, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001')
ON CONFLICT DO NOTHING;

-- The leads inbox for Super Admin, Admin and Employee; the website editor for Super Admin only.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES ('leads.view'), ('leads.manage')) AS p("permission")
WHERE r."code" IN ('super_admin', 'admin', 'employee')
ON CONFLICT DO NOTHING;
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'cms.manage' FROM "roles" r WHERE r."code" = 'super_admin'
ON CONFLICT DO NOTHING;
