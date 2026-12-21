-- CreateEnum
CREATE TYPE "status_tone" AS ENUM ('neutral', 'good', 'warning', 'critical');

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "status_id" UUID;

-- AlterTable
ALTER TABLE "service_events" ADD COLUMN     "from_status_id" UUID,
ADD COLUMN     "to_status_id" UUID;

-- CreateTable
CREATE TABLE "order_statuses" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "stage" "service_status" NOT NULL,
    "default_for" "service_status",
    "tone" "status_tone" NOT NULL DEFAULT 'neutral',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "order_statuses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_status_transitions" (
    "id" UUID NOT NULL,
    "from_status_id" UUID NOT NULL,
    "to_status_id" UUID NOT NULL,
    "needs_override" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "order_status_transitions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "order_statuses_code_key" ON "order_statuses"("code");

-- CreateIndex
CREATE UNIQUE INDEX "order_statuses_default_for_key" ON "order_statuses"("default_for");

-- CreateIndex
CREATE INDEX "order_statuses_stage_idx" ON "order_statuses"("stage");

-- CreateIndex
CREATE INDEX "order_status_transitions_to_status_id_idx" ON "order_status_transitions"("to_status_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_status_transitions_from_status_id_to_status_id_key" ON "order_status_transitions"("from_status_id", "to_status_id");

-- CreateIndex
CREATE INDEX "orders_status_id_install_date_idx" ON "orders"("status_id", "install_date");

-- CreateIndex
CREATE INDEX "service_events_from_status_id_idx" ON "service_events"("from_status_id");

-- CreateIndex
CREATE INDEX "service_events_to_status_id_idx" ON "service_events"("to_status_id");

-- AddForeignKey
ALTER TABLE "order_status_transitions" ADD CONSTRAINT "order_status_transitions_from_status_id_fkey" FOREIGN KEY ("from_status_id") REFERENCES "order_statuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_status_transitions" ADD CONSTRAINT "order_status_transitions_to_status_id_fkey" FOREIGN KEY ("to_status_id") REFERENCES "order_statuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_status_id_fkey" FOREIGN KEY ("status_id") REFERENCES "order_statuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_events" ADD CONSTRAINT "service_events_from_status_id_fkey" FOREIGN KEY ("from_status_id") REFERENCES "order_statuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_events" ADD CONSTRAINT "service_events_to_status_id_fkey" FOREIGN KEY ("to_status_id") REFERENCES "order_statuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Business data: soft delete only.
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "order_statuses" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "order_status_transitions" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- One status per stage, as the CRM worked before statuses became configurable. pnpm db:seed adds
-- the same rows on a new install; both match on code.
INSERT INTO "order_statuses" ("id", "code", "name", "stage", "default_for", "tone", "sort_order", "active", "updated_at", "created_by") VALUES
  ('019b3fa0-0000-7000-8000-000000000001', 'draft', 'Draft', 'draft', 'draft', 'neutral', 10, true, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000002', 'booked', 'Booked', 'booked', 'booked', 'neutral', 20, true, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000003', 'scheduled', 'Scheduled', 'scheduled', 'scheduled', 'warning', 30, true, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000004', 'installed', 'Installed', 'installed', 'installed', 'good', 40, true, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000005', 'cancelled', 'Cancelled', 'cancelled', 'cancelled', 'critical', 50, true, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000006', 'disconnected', 'Disconnected', 'disconnected', 'disconnected', 'critical', 60, true, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001')
ON CONFLICT DO NOTHING;

-- The steps of the stage line. Re-opening an installed order needs orders.override and a reason (spec §5.3).
INSERT INTO "order_status_transitions" ("id", "from_status_id", "to_status_id", "needs_override", "sort_order", "updated_at", "created_by") VALUES
  ('019b3fa0-0000-7000-8000-000000000101', '019b3fa0-0000-7000-8000-000000000001', '019b3fa0-0000-7000-8000-000000000002', false, 0, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000102', '019b3fa0-0000-7000-8000-000000000002', '019b3fa0-0000-7000-8000-000000000003', false, 10, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000103', '019b3fa0-0000-7000-8000-000000000002', '019b3fa0-0000-7000-8000-000000000005', false, 20, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000104', '019b3fa0-0000-7000-8000-000000000003', '019b3fa0-0000-7000-8000-000000000004', false, 30, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000105', '019b3fa0-0000-7000-8000-000000000003', '019b3fa0-0000-7000-8000-000000000005', false, 40, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000106', '019b3fa0-0000-7000-8000-000000000004', '019b3fa0-0000-7000-8000-000000000006', false, 50, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000107', '019b3fa0-0000-7000-8000-000000000004', '019b3fa0-0000-7000-8000-000000000003', true, 60, CURRENT_TIMESTAMP, '00000000-0000-7000-8000-000000000001')
ON CONFLICT DO NOTHING;

-- orders.status_id is filled by the worker in batches (job status-backfill); until then an order
-- without one shows the default status of its stage.
