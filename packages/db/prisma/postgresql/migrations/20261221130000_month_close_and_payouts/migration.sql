-- AlterTable
ALTER TABLE "agent_multipliers" ADD COLUMN     "live_key" VARCHAR(90);

-- One live multiplier per agent, month and source. A duplicate saved before this release makes
-- the unique index below fail: remove one of the two first.
UPDATE "agent_multipliers"
SET "live_key" = "agent_id"::text || '|' || to_char("month", 'YYYY-MM') || '|' || COALESCE("source_id"::text, 'any')
WHERE "deleted_at" IS NULL;

-- AlterTable
ALTER TABLE "commission_lines" ADD COLUMN     "earned_month" DATE;

-- AlterTable
ALTER TABLE "commission_periods" ADD COLUMN     "closed_at" TIMESTAMPTZ(3),
ADD COLUMN     "closed_by" UUID;

-- CreateTable
CREATE TABLE "agent_payouts" (
    "id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "owed_cents" BIGINT NOT NULL,
    "paid_cents" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'CAD',
    "paid_on" DATE NOT NULL,
    "method" TEXT,
    "reference" TEXT,
    "note" TEXT,
    "snapshot" JSONB NOT NULL,
    "live_key" VARCHAR(50),
    "unmark_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "agent_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_payouts_live_key_key" ON "agent_payouts"("live_key");

-- CreateIndex
CREATE INDEX "agent_payouts_agent_id_month_idx" ON "agent_payouts"("agent_id", "month");

-- CreateIndex
CREATE INDEX "agent_payouts_month_idx" ON "agent_payouts"("month");

-- CreateIndex
CREATE INDEX "agent_payouts_paid_on_idx" ON "agent_payouts"("paid_on");

-- CreateIndex
CREATE UNIQUE INDEX "agent_multipliers_live_key_key" ON "agent_multipliers"("live_key");

-- CreateIndex
CREATE INDEX "commission_lines_rate_entry_id_idx" ON "commission_lines"("rate_entry_id");

-- AddForeignKey
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_rate_entry_id_fkey" FOREIGN KEY ("rate_entry_id") REFERENCES "rate_card_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_payouts" ADD CONSTRAINT "agent_payouts_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Invariants the application also enforces.
ALTER TABLE "commission_lines"
  ADD CONSTRAINT "commission_lines_earned_month_is_month" CHECK ("earned_month" IS NULL OR EXTRACT(DAY FROM "earned_month") = 1);
ALTER TABLE "commission_periods"
  ADD CONSTRAINT "commission_periods_closed_fields" CHECK (
    ("status" = 'closed') = ("closed_at" IS NOT NULL AND "closed_by" IS NOT NULL AND "final_tier" IS NOT NULL)
  );
ALTER TABLE "agent_multipliers"
  ADD CONSTRAINT "agent_multipliers_live_key_when_live" CHECK (("deleted_at" IS NULL) = ("live_key" IS NOT NULL));
ALTER TABLE "agent_payouts"
  ADD CONSTRAINT "agent_payouts_month_is_month" CHECK (EXTRACT(DAY FROM "month") = 1),
  ADD CONSTRAINT "agent_payouts_paid_not_negative" CHECK ("paid_cents" >= 0),
  ADD CONSTRAINT "agent_payouts_live_key_when_live" CHECK (("deleted_at" IS NULL) = ("live_key" IS NOT NULL)),
  ADD CONSTRAINT "agent_payouts_unmark_has_reason" CHECK ("deleted_at" IS NULL OR "unmark_reason" IS NOT NULL);

-- Payouts are unmarked, never removed.
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "agent_payouts" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
