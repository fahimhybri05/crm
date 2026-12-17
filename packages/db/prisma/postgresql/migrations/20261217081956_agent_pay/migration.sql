-- CreateEnum
CREATE TYPE "agent_ledger_kind" AS ENUM ('earned', 'clawback', 'adjustment', 'payment');

-- CreateTable
CREATE TABLE "agent_rates" (
    "id" UUID NOT NULL,
    "scope_key" VARCHAR(36) NOT NULL,
    "agent_id" UUID,
    "product_id" UUID NOT NULL,
    "amount_cents" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'CAD',
    "effective_from" DATE NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "agent_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_ledger" (
    "id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "kind" "agent_ledger_kind" NOT NULL,
    "amount_cents" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'CAD',
    "order_id" UUID,
    "period" DATE NOT NULL,
    "occurred_on" DATE NOT NULL,
    "method" TEXT,
    "reference" TEXT,
    "reason" TEXT,
    "detail" JSONB,
    "policy_version" INTEGER NOT NULL,
    "idempotency_key" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "agent_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_rates_agent_id_idx" ON "agent_rates"("agent_id");

-- CreateIndex
CREATE INDEX "agent_rates_product_id_idx" ON "agent_rates"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_rates_scope_key_product_id_effective_from_key" ON "agent_rates"("scope_key", "product_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "agent_ledger_idempotency_key_key" ON "agent_ledger"("idempotency_key");

-- CreateIndex
CREATE INDEX "agent_ledger_agent_id_period_idx" ON "agent_ledger"("agent_id", "period");

-- CreateIndex
CREATE INDEX "agent_ledger_period_idx" ON "agent_ledger"("period");

-- CreateIndex
CREATE INDEX "agent_ledger_policy_version_idx" ON "agent_ledger"("policy_version");

-- CreateIndex
CREATE INDEX "agent_ledger_order_id_idx" ON "agent_ledger"("order_id");

-- AddForeignKey
ALTER TABLE "agent_rates" ADD CONSTRAINT "agent_rates_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_rates" ADD CONSTRAINT "agent_rates_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_ledger" ADD CONSTRAINT "agent_ledger_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_ledger" ADD CONSTRAINT "agent_ledger_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_ledger" ADD CONSTRAINT "agent_ledger_policy_version_fkey" FOREIGN KEY ("policy_version") REFERENCES "policy_versions"("version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rules that the Prisma schema cannot express.

ALTER TABLE "agent_rates"
  ADD CONSTRAINT "agent_rates_amount_not_negative" CHECK ("amount_cents" >= 0),
  ADD CONSTRAINT "agent_rates_scope_matches_agent" CHECK (
    ("agent_id" IS NULL AND "scope_key" = 'default') OR ("scope_key" = "agent_id"::text)
  );

ALTER TABLE "agent_ledger"
  ADD CONSTRAINT "agent_ledger_period_is_month" CHECK (EXTRACT(DAY FROM "period") = 1),
  ADD CONSTRAINT "agent_ledger_amount_matches_kind" CHECK (
    ("kind" = 'earned' AND "amount_cents" >= 0 AND "order_id" IS NOT NULL)
    OR ("kind" = 'clawback' AND "amount_cents" <= 0 AND "order_id" IS NOT NULL)
    OR ("kind" = 'payment' AND "amount_cents" < 0)
    OR ("kind" = 'adjustment' AND "amount_cents" <> 0 AND btrim(coalesce("reason", '')) <> '')
  ),
  -- An order earns once and is taken back once.
  ADD CONSTRAINT "agent_ledger_one_per_order" CHECK (
    "kind" NOT IN ('earned', 'clawback')
    OR "idempotency_key" = 'agent-pay:' || "kind"::text || ':' || "order_id"::text
  );

-- History: rows can only be added.
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "agent_ledger" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
-- Business data: soft delete only.
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "agent_rates" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- Roles that already exist get the new permissions; new installs get them from the seed.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
JOIN (VALUES
  ('super_admin', 'commission.rates'),
  ('super_admin', 'commission.pay'),
  ('admin', 'commission.pay'),
  ('finance', 'commission.pay')
) AS p("role_code", "permission") ON p."role_code" = r."code"
ON CONFLICT DO NOTHING;
