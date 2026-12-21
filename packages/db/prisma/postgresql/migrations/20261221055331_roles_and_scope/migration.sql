-- CreateEnum
CREATE TYPE "order_scope" AS ENUM ('all', 'assigned', 'own');

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "assigned_employee_id" UUID;

-- AlterTable
ALTER TABLE "roles" ADD COLUMN     "order_scope" "order_scope" NOT NULL DEFAULT 'all',
ADD COLUMN     "shows_commission" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "agent_id" UUID;

-- CreateTable
CREATE TABLE "user_access" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "order_scope" "order_scope",
    "can_view_commission" BOOLEAN,
    "can_change_status" BOOLEAN,
    "can_export" BOOLEAN,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "user_access_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_access_user_id_key" ON "user_access"("user_id");

-- CreateIndex
CREATE INDEX "orders_assigned_employee_id_idx" ON "orders"("assigned_employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "users_agent_id_key" ON "users"("agent_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_access" ADD CONSTRAINT "user_access_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_assigned_employee_id_fkey" FOREIGN KEY ("assigned_employee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Business data: soft delete only.
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "user_access" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- Data Entry never saw commission; record that on the role.
UPDATE "roles" SET "shows_commission" = false WHERE "code" = 'data_entry';

-- Roles that already exist keep what they could do; new installs get it from the seed.
-- The Employee and Agent roles are added by pnpm db:seed.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
JOIN (VALUES
  ('super_admin', 'orders.assign'),
  ('super_admin', 'orders.reassign_agent'),
  ('admin', 'orders.assign'),
  ('admin', 'orders.reassign_agent')
) AS p("role_code", "permission") ON p."role_code" = r."code"
ON CONFLICT DO NOTHING;

-- Every role that could read payouts, including roles added by hand, keeps reading statements
-- and provider amounts.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT rp."role_id", p."permission"
FROM "role_permissions" rp
CROSS JOIN (VALUES ('commission.view_own'), ('commission.view_dealer')) AS p("permission")
WHERE rp."permission" = 'payouts.view'
ON CONFLICT DO NOTHING;
