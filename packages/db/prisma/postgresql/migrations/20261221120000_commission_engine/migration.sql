-- CreateEnum
CREATE TYPE "commission_mode" AS ENUM ('own_rate', 'same_as_product', 'flat');

-- CreateEnum
CREATE TYPE "commission_layer" AS ENUM ('dealer', 'agent');

-- CreateEnum
CREATE TYPE "commission_line_kind" AS ENUM ('earn', 'void', 'clawback', 'adjustment');

-- CreateEnum
CREATE TYPE "commission_period_status" AS ENUM ('open', 'closed');

-- CreateEnum
CREATE TYPE "rate_card_kind" AS ENUM ('agent', 'dealer_tier');

-- AlterTable
ALTER TABLE "agents" ADD COLUMN     "earns_payout" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "commission_rev" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "commission_synced_version" INTEGER;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "commission_mode" "commission_mode" NOT NULL DEFAULT 'own_rate',
ADD COLUMN     "commission_ref_product_id" UUID,
ADD COLUMN     "flat_amount_cents" BIGINT;

-- CreateTable
CREATE TABLE "rate_card_entries" (
    "id" UUID NOT NULL,
    "kind" "rate_card_kind" NOT NULL,
    "agent_id" UUID,
    "tier" INTEGER,
    "card_key" VARCHAR(50) NOT NULL,
    "product_id" UUID NOT NULL,
    "source_id" UUID,
    "source_key" VARCHAR(36) NOT NULL,
    "amount_cents" BIGINT,
    "currency" CHAR(3) NOT NULL DEFAULT 'CAD',
    "effective_from" DATE NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "rate_card_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_multipliers" (
    "id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "source_id" UUID,
    "basis_points" INTEGER NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "agent_multipliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_periods" (
    "id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "status" "commission_period_status" NOT NULL DEFAULT 'open',
    "final_tier" INTEGER,
    "needs_sync" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "commission_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_lines" (
    "id" UUID NOT NULL,
    "layer" "commission_layer" NOT NULL,
    "kind" "commission_line_kind" NOT NULL,
    "order_id" UUID,
    "order_line_id" UUID,
    "agent_id" UUID NOT NULL,
    "source_id" UUID,
    "product_id" UUID,
    "rate_product_id" UUID,
    "quantity" INTEGER,
    "month" DATE NOT NULL,
    "tier" INTEGER,
    "rate_cents" BIGINT,
    "basis_points" INTEGER,
    "rate_missing" BOOLEAN NOT NULL DEFAULT false,
    "rate_entry_id" UUID,
    "amount_cents" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'CAD',
    "reverses_line_id" UUID,
    "reason" TEXT,
    "policy_version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "commission_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "rate_card_entries_agent_id_idx" ON "rate_card_entries"("agent_id");

-- CreateIndex
CREATE INDEX "rate_card_entries_product_id_idx" ON "rate_card_entries"("product_id");

-- CreateIndex
CREATE INDEX "rate_card_entries_source_id_idx" ON "rate_card_entries"("source_id");

-- CreateIndex
CREATE UNIQUE INDEX "rate_card_entries_card_key_product_id_source_key_effective__key" ON "rate_card_entries"("card_key", "product_id", "source_key", "effective_from");

-- CreateIndex
CREATE INDEX "agent_multipliers_agent_id_month_idx" ON "agent_multipliers"("agent_id", "month");

-- CreateIndex
CREATE INDEX "agent_multipliers_source_id_idx" ON "agent_multipliers"("source_id");

-- CreateIndex
CREATE INDEX "agent_multipliers_month_idx" ON "agent_multipliers"("month");

-- CreateIndex
CREATE UNIQUE INDEX "commission_periods_month_key" ON "commission_periods"("month");

-- CreateIndex
CREATE INDEX "commission_periods_needs_sync_idx" ON "commission_periods"("needs_sync");

-- CreateIndex
CREATE UNIQUE INDEX "commission_lines_reverses_line_id_key" ON "commission_lines"("reverses_line_id");

-- CreateIndex
CREATE INDEX "commission_lines_order_id_idx" ON "commission_lines"("order_id");

-- CreateIndex
CREATE INDEX "commission_lines_order_line_id_idx" ON "commission_lines"("order_line_id");

-- CreateIndex
CREATE INDEX "commission_lines_agent_id_month_idx" ON "commission_lines"("agent_id", "month");

-- CreateIndex
CREATE INDEX "commission_lines_month_layer_idx" ON "commission_lines"("month", "layer");

-- CreateIndex
CREATE INDEX "commission_lines_source_id_idx" ON "commission_lines"("source_id");

-- CreateIndex
CREATE INDEX "commission_lines_product_id_idx" ON "commission_lines"("product_id");

-- CreateIndex
CREATE INDEX "commission_lines_rate_product_id_idx" ON "commission_lines"("rate_product_id");

-- CreateIndex
CREATE INDEX "commission_lines_policy_version_idx" ON "commission_lines"("policy_version");

-- CreateIndex
CREATE INDEX "products_commission_ref_product_id_idx" ON "products"("commission_ref_product_id");

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_commission_ref_product_id_fkey" FOREIGN KEY ("commission_ref_product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_card_entries" ADD CONSTRAINT "rate_card_entries_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_card_entries" ADD CONSTRAINT "rate_card_entries_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_card_entries" ADD CONSTRAINT "rate_card_entries_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "lead_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_multipliers" ADD CONSTRAINT "agent_multipliers_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_multipliers" ADD CONSTRAINT "agent_multipliers_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "lead_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_order_line_id_fkey" FOREIGN KEY ("order_line_id") REFERENCES "order_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "lead_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_rate_product_id_fkey" FOREIGN KEY ("rate_product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_reverses_line_id_fkey" FOREIGN KEY ("reverses_line_id") REFERENCES "commission_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_policy_version_fkey" FOREIGN KEY ("policy_version") REFERENCES "policy_versions"("version") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Invariants the application also enforces.
ALTER TABLE "rate_card_entries"
  ADD CONSTRAINT "rate_card_entries_amount_not_negative" CHECK ("amount_cents" IS NULL OR "amount_cents" >= 0),
  ADD CONSTRAINT "rate_card_entries_card_matches" CHECK (
    ("kind" = 'agent' AND "agent_id" IS NOT NULL AND "tier" IS NULL AND "card_key" = 'agent:' || "agent_id"::text)
    OR ("kind" = 'dealer_tier' AND "agent_id" IS NULL AND "tier" >= 1 AND "card_key" = 'tier:' || "tier"::text)
  ),
  ADD CONSTRAINT "rate_card_entries_source_matches" CHECK (
    ("source_id" IS NULL AND "source_key" = 'any') OR "source_key" = "source_id"::text
  );
ALTER TABLE "agent_multipliers"
  ADD CONSTRAINT "agent_multipliers_month_is_month" CHECK (EXTRACT(DAY FROM "month") = 1),
  ADD CONSTRAINT "agent_multipliers_basis_points_range" CHECK ("basis_points" BETWEEN 1 AND 100000);
ALTER TABLE "commission_periods"
  ADD CONSTRAINT "commission_periods_month_is_month" CHECK (EXTRACT(DAY FROM "month") = 1),
  ADD CONSTRAINT "commission_periods_final_tier" CHECK ("final_tier" IS NULL OR "final_tier" >= 1);
ALTER TABLE "products"
  ADD CONSTRAINT "products_commission_reference" CHECK (
    ("commission_mode" = 'same_as_product') = ("commission_ref_product_id" IS NOT NULL)
    AND ("commission_ref_product_id" IS NULL OR "commission_ref_product_id" <> "id")
  ),
  ADD CONSTRAINT "products_flat_amount_not_negative" CHECK ("flat_amount_cents" IS NULL OR "flat_amount_cents" >= 0);
ALTER TABLE "commission_lines"
  ADD CONSTRAINT "commission_lines_month_is_month" CHECK (EXTRACT(DAY FROM "month") = 1),
  ADD CONSTRAINT "commission_lines_amount_matches_kind" CHECK (
    ("kind" = 'earn' AND "amount_cents" >= 0)
    OR ("kind" IN ('void', 'clawback') AND "amount_cents" <= 0)
    OR "kind" = 'adjustment'
  ),
  ADD CONSTRAINT "commission_lines_reversal_has_target" CHECK (
    ("kind" IN ('void', 'clawback')) = ("reverses_line_id" IS NOT NULL)
  ),
  ADD CONSTRAINT "commission_lines_earn_is_complete" CHECK (
    "kind" <> 'earn'
    OR ("order_line_id" IS NOT NULL AND "product_id" IS NOT NULL AND "quantity" >= 1 AND "rate_cents" IS NOT NULL)
  ),
  ADD CONSTRAINT "commission_lines_layer_fields" CHECK (
    ("layer" = 'dealer' AND "basis_points" IS NULL) OR ("layer" = 'agent' AND "tier" IS NULL)
  );

-- Money history and rate history are never changed or removed.
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "commission_lines" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "rate_card_entries" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "agent_multipliers" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "commission_periods" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
