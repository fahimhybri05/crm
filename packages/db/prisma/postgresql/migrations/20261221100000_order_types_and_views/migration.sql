-- CreateEnum
CREATE TYPE "order_type" AS ENUM ('residential', 'business', 'mobile', '5g');

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "order_type" "order_type";

-- CreateTable
CREATE TABLE "saved_views" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "page" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "query" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "saved_views_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "saved_views_user_id_page_idx" ON "saved_views"("user_id", "page");

-- AddForeignKey
ALTER TABLE "saved_views" ADD CONSTRAINT "saved_views_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Business data: soft delete only.
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "saved_views" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- orders.order_type is inferred for existing orders by the worker in batches; until then it is null.
