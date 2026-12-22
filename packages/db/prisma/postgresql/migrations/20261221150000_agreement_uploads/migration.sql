-- CreateEnum
CREATE TYPE "agreement_item_status" AS ENUM ('processing', 'extracted', 'needs_review', 'duplicate', 'failed', 'confirmed', 'skipped');

-- CreateEnum
CREATE TYPE "extraction_method" AS ENUM ('text', 'ocr');

-- CreateTable
CREATE TABLE "stored_files" (
    "id" UUID NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "original_name" VARCHAR(500) NOT NULL,
    "storage_key" VARCHAR(200) NOT NULL,
    "order_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "upload_batches" (
    "id" UUID NOT NULL,
    "agent_id" UUID,
    "source_id" UUID,
    "sale_date" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "upload_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agreement_items" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "status" "agreement_item_status" NOT NULL DEFAULT 'processing',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "error" VARCHAR(500),
    "fields" JSONB,
    "hint" JSONB,
    "same_file_as" UUID,
    "duplicate_order_id" UUID,
    "order_id" UUID,
    "purge_after" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "agreement_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extraction_runs" (
    "id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "method" "extraction_method" NOT NULL,
    "template" VARCHAR(40) NOT NULL,
    "parser_version" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "fields" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "extraction_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_storage_key_key" ON "stored_files"("storage_key");

-- CreateIndex
CREATE INDEX "stored_files_sha256_idx" ON "stored_files"("sha256");

-- CreateIndex
CREATE INDEX "stored_files_order_id_idx" ON "stored_files"("order_id");

-- CreateIndex
CREATE INDEX "upload_batches_agent_id_idx" ON "upload_batches"("agent_id");

-- CreateIndex
CREATE INDEX "upload_batches_source_id_idx" ON "upload_batches"("source_id");

-- CreateIndex
CREATE INDEX "upload_batches_created_by_idx" ON "upload_batches"("created_by");

-- CreateIndex
CREATE INDEX "agreement_items_batch_id_idx" ON "agreement_items"("batch_id");

-- CreateIndex
CREATE INDEX "agreement_items_file_id_idx" ON "agreement_items"("file_id");

-- CreateIndex
CREATE INDEX "agreement_items_status_locked_until_idx" ON "agreement_items"("status", "locked_until");

-- CreateIndex
CREATE INDEX "agreement_items_duplicate_order_id_idx" ON "agreement_items"("duplicate_order_id");

-- CreateIndex
CREATE INDEX "agreement_items_order_id_idx" ON "agreement_items"("order_id");

-- CreateIndex
CREATE INDEX "agreement_items_purge_after_idx" ON "agreement_items"("purge_after");

-- CreateIndex
CREATE INDEX "agreement_items_created_by_idx" ON "agreement_items"("created_by");

-- CreateIndex
CREATE INDEX "agreement_items_same_file_as_idx" ON "agreement_items"("same_file_as");

-- CreateIndex
CREATE INDEX "extraction_runs_item_id_idx" ON "extraction_runs"("item_id");

-- CreateIndex
CREATE INDEX "extraction_runs_file_id_idx" ON "extraction_runs"("file_id");

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "upload_batches" ADD CONSTRAINT "upload_batches_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "upload_batches" ADD CONSTRAINT "upload_batches_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "lead_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agreement_items" ADD CONSTRAINT "agreement_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "upload_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agreement_items" ADD CONSTRAINT "agreement_items_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agreement_items" ADD CONSTRAINT "agreement_items_duplicate_order_id_fkey" FOREIGN KEY ("duplicate_order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agreement_items" ADD CONSTRAINT "agreement_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extraction_runs" ADD CONSTRAINT "extraction_runs_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "agreement_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extraction_runs" ADD CONSTRAINT "extraction_runs_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Invariants the application also enforces.
ALTER TABLE "stored_files"
  ADD CONSTRAINT "stored_files_sha256_is_hex" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "stored_files_size_positive" CHECK ("byte_size" > 0);
ALTER TABLE "agreement_items"
  ADD CONSTRAINT "agreement_items_confirmed_has_order" CHECK (("status" = 'confirmed') = ("order_id" IS NOT NULL)),
  ADD CONSTRAINT "agreement_items_attempts_not_negative" CHECK ("attempts" >= 0);

CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "stored_files" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "upload_batches" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "agreement_items" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "extraction_runs" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- New permissions. Only Super Admin deletes orders (spec G17); every role that creates orders
-- may download the agreements of the orders it can see.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'orders.delete' FROM "roles" r WHERE r."code" = 'super_admin'
ON CONFLICT DO NOTHING;
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT DISTINCT rp."role_id", 'files.download'
FROM "role_permissions" rp
WHERE rp."permission" IN ('orders.create', 'customers.unmask')
ON CONFLICT DO NOTHING;
