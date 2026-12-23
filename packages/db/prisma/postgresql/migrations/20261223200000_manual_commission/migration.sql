-- Mobile commission as amounts typed per order line (spec §17 G10), approved by the owner on
-- 2026-12-23. Additive: older code never sets the new mode, and ignores the new columns.
ALTER TYPE "commission_mode" ADD VALUE 'manual';

ALTER TABLE "order_lines" ADD COLUMN "detail" VARCHAR(200),
ADD COLUMN "agent_amount_cents" BIGINT,
ADD COLUMN "dealer_amount_cents" BIGINT;

ALTER TABLE "order_lines"
  ADD CONSTRAINT "order_lines_manual_amounts_range"
  CHECK ("agent_amount_cents" BETWEEN 0 AND 100000000 AND "dealer_amount_cents" BETWEEN 0 AND 100000000);

ALTER TABLE "commission_lines" ADD COLUMN "manual" BOOLEAN NOT NULL DEFAULT false;
