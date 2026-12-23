-- Inspire commission statement reconciliation (0.27.0, ADR 0015).
-- Additive only: three new tables, two enums and one permission grant.
-- CreateEnum
CREATE TYPE "reconciliation_status" AS ENUM ('mapping', 'previewed', 'applied');

-- CreateEnum
CREATE TYPE "statement_match" AS ENUM ('account', 'order_number', 'phone', 'manual', 'none');

-- CreateTable
CREATE TABLE "reconciliation_mappings" (
    "id" UUID NOT NULL,
    "sender" VARCHAR(100) NOT NULL,
    "columns" JSONB NOT NULL,
    "header_row" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "reconciliation_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_imports" (
    "id" UUID NOT NULL,
    "sender" VARCHAR(100) NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'rogers',
    "month" DATE NOT NULL,
    "file_id" UUID NOT NULL,
    "status" "reconciliation_status" NOT NULL DEFAULT 'mapping',
    "columns" JSONB,
    "header_row" INTEGER,
    "applied_at" TIMESTAMPTZ(3),
    "applied_by" UUID,
    "result" JSONB,
    "counts" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "reconciliation_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_rows" (
    "id" UUID NOT NULL,
    "import_id" UUID NOT NULL,
    "row_number" INTEGER NOT NULL,
    "cells" JSONB NOT NULL,
    "match" "statement_match" NOT NULL DEFAULT 'none',
    "amount_cents" BIGINT,
    "order_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "reconciliation_rows_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_mappings_sender_key" ON "reconciliation_mappings"("sender");

-- CreateIndex
CREATE INDEX "reconciliation_imports_month_provider_idx" ON "reconciliation_imports"("month", "provider");

-- CreateIndex
CREATE INDEX "reconciliation_imports_file_id_idx" ON "reconciliation_imports"("file_id");

-- CreateIndex
CREATE INDEX "reconciliation_rows_import_id_match_idx" ON "reconciliation_rows"("import_id", "match");

-- CreateIndex
CREATE INDEX "reconciliation_rows_order_id_idx" ON "reconciliation_rows"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_rows_import_id_row_number_key" ON "reconciliation_rows"("import_id", "row_number");

-- AddForeignKey
ALTER TABLE "reconciliation_imports" ADD CONSTRAINT "reconciliation_imports_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_rows" ADD CONSTRAINT "reconciliation_rows_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "reconciliation_imports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_rows" ADD CONSTRAINT "reconciliation_rows_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Invariants the application also checks.
ALTER TABLE "reconciliation_mappings"
  ADD CONSTRAINT "reconciliation_mappings_header_row_valid" CHECK ("header_row" >= 0),
  ADD CONSTRAINT "reconciliation_mappings_sender_lower" CHECK ("sender" = lower("sender") AND "sender" <> '');
ALTER TABLE "reconciliation_imports"
  ADD CONSTRAINT "reconciliation_imports_month_is_month" CHECK (EXTRACT(DAY FROM "month") = 1),
  ADD CONSTRAINT "reconciliation_imports_header_row_valid" CHECK ("header_row" IS NULL OR "header_row" >= 0),
  ADD CONSTRAINT "reconciliation_imports_sender_lower" CHECK ("sender" = lower("sender") AND "sender" <> ''),
  ADD CONSTRAINT "reconciliation_imports_applied_consistent" CHECK (("status" = 'applied') = ("applied_at" IS NOT NULL AND "applied_by" IS NOT NULL AND "result" IS NOT NULL));
ALTER TABLE "reconciliation_rows"
  ADD CONSTRAINT "reconciliation_rows_row_number_valid" CHECK ("row_number" >= 1),
  ADD CONSTRAINT "reconciliation_rows_match_has_order" CHECK (("match" = 'none') = ("order_id" IS NULL));

-- Rows are soft-deleted only. Updates stay allowed: a manual match changes order_id, and a
-- retention purge blanks the cells.
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "reconciliation_mappings" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "reconciliation_imports" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "reconciliation_rows" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- Reconciling statements starts with the Super Admin only.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'commission.reconcile' FROM "roles" r WHERE r."code" = 'super_admin'
ON CONFLICT DO NOTHING;
