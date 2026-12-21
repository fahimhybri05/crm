-- CreateTable
CREATE TABLE "idempotent_requests" (
    "id" UUID NOT NULL,
    "key" VARCHAR(191) NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "response" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "idempotent_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "idempotent_requests_key_key" ON "idempotent_requests"("key");


-- Stored answers are kept: soft delete only.
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "idempotent_requests" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- Filters by order type, and lets the worker find untyped orders without a full scan.
CREATE INDEX "orders_order_type_idx" ON "orders"("order_type");
