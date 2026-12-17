-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "service_status" AS ENUM ('draft', 'booked', 'scheduled', 'installed', 'cancelled', 'disconnected');

-- CreateEnum
CREATE TYPE "commission_status" AS ENUM ('not_due', 'expected', 'paid', 'missing', 'disputed', 'clawed_back', 'void');

-- CreateEnum
CREATE TYPE "account_type" AS ENUM ('wireline', 'business', 'ban_5g', 'other');

-- CreateEnum
CREATE TYPE "customer_type" AS ENUM ('person', 'business');

-- CreateEnum
CREATE TYPE "attribution_rule" AS ENUM ('folder', 'oasys_login', 'manual');

-- CreateEnum
CREATE TYPE "order_link" AS ENUM ('renewal', 'add_on');

-- CreateEnum
CREATE TYPE "event_origin" AS ENUM ('user', 'system', 'import', 'legacy_import');

-- CreateEnum
CREATE TYPE "import_status" AS ENUM ('uploaded', 'parsed', 'previewed', 'committing', 'committed', 'failed', 'rolled_back');

-- CreateEnum
CREATE TYPE "import_row_status" AS ENUM ('pending', 'valid', 'warning', 'error', 'committed');

-- CreateEnum
CREATE TYPE "exception_severity" AS ENUM ('info', 'warning', 'error');

-- CreateEnum
CREATE TYPE "exception_status" AS ENUM ('open', 'in_progress', 'resolved', 'ignored');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "password_hash" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "role_id" UUID NOT NULL,
    "permission" TEXT NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id","permission")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("user_id","role_id")
);

-- CreateTable
CREATE TABLE "policy_versions" (
    "version" INTEGER NOT NULL,
    "effective_from" DATE NOT NULL,
    "config" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "policy_versions_pkey" PRIMARY KEY ("version")
);

-- CreateTable
CREATE TABLE "agents" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "team" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_aliases" (
    "id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "system" TEXT NOT NULL,
    "alias" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "agent_aliases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_sources" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "lead_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "speed_mbps" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_aliases" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "alias" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "product_aliases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL,
    "type" "customer_type" NOT NULL,
    "first_name" TEXT,
    "last_name" TEXT,
    "legal_name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "addresses" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "unit" TEXT,
    "street" TEXT,
    "city" TEXT,
    "province" CHAR(2),
    "postal_code" TEXT,
    "raw_text" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'rogers',
    "number" TEXT NOT NULL,
    "type" "account_type" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "service_address_id" UUID,
    "account_id" UUID,
    "agent_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "related_order_id" UUID,
    "link_type" "order_link",
    "import_row_id" UUID,
    "provider" TEXT NOT NULL DEFAULT 'rogers',
    "order_number" TEXT,
    "sale_date" DATE NOT NULL,
    "install_date" DATE,
    "service_status" "service_status" NOT NULL DEFAULT 'draft',
    "commission_status" "commission_status" NOT NULL DEFAULT 'not_due',
    "is_renewal" BOOLEAN NOT NULL DEFAULT false,
    "ref_flag" BOOLEAN,
    "attribution_rule" "attribution_rule" NOT NULL,
    "portal_login" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_lines" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "is_base" BOOLEAN NOT NULL,
    "monthly_price_cents" BIGINT,
    "currency" CHAR(3) NOT NULL DEFAULT 'CAD',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_events" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "from_status" "service_status",
    "to_status" "service_status" NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "origin" "event_origin" NOT NULL,
    "forced" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "policy_version" INTEGER NOT NULL,
    "idempotency_key" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "service_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_events" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "from_status" "commission_status",
    "to_status" "commission_status" NOT NULL,
    "amount_cents" BIGINT,
    "currency" CHAR(3) NOT NULL DEFAULT 'CAD',
    "pay_period" TEXT,
    "reference" TEXT,
    "legacy_value" TEXT,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "origin" "event_origin" NOT NULL,
    "forced" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "policy_version" INTEGER NOT NULL,
    "idempotency_key" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "payout_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exceptions" (
    "id" UUID NOT NULL,
    "rule_code" TEXT NOT NULL,
    "severity" "exception_severity" NOT NULL,
    "status" "exception_status" NOT NULL DEFAULT 'open',
    "details" JSONB NOT NULL DEFAULT '{}',
    "order_id" UUID,
    "import_row_id" UUID,
    "assignee_id" UUID,
    "resolution" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imports" (
    "id" UUID NOT NULL,
    "file_name" VARCHAR(500) NOT NULL,
    "file_hash" CHAR(64) NOT NULL,
    "storage_key" VARCHAR(500) NOT NULL,
    "status" "import_status" NOT NULL DEFAULT 'uploaded',
    "mapping" JSONB NOT NULL DEFAULT '{}',
    "checkpoint_row" INTEGER NOT NULL DEFAULT 0,
    "committed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_rows" (
    "id" UUID NOT NULL,
    "import_id" UUID NOT NULL,
    "row_number" INTEGER NOT NULL,
    "status" "import_row_status" NOT NULL DEFAULT 'pending',
    "raw" JSONB NOT NULL,
    "issues" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "import_rows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "diff" JSONB NOT NULL,
    "ip" INET,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox" (
    "id" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(3),

    CONSTRAINT "outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "roles_code_key" ON "roles"("code");

-- CreateIndex
CREATE INDEX "user_roles_role_id_idx" ON "user_roles"("role_id");

-- CreateIndex
CREATE INDEX "policy_versions_effective_from_idx" ON "policy_versions"("effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "agents_code_key" ON "agents"("code");

-- CreateIndex
CREATE INDEX "agent_aliases_agent_id_idx" ON "agent_aliases"("agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_aliases_system_alias_key" ON "agent_aliases"("system", "alias");

-- CreateIndex
CREATE UNIQUE INDEX "lead_sources_code_key" ON "lead_sources"("code");

-- CreateIndex
CREATE UNIQUE INDEX "products_code_key" ON "products"("code");

-- CreateIndex
CREATE UNIQUE INDEX "product_aliases_alias_key" ON "product_aliases"("alias");

-- CreateIndex
CREATE INDEX "product_aliases_product_id_idx" ON "product_aliases"("product_id");

-- CreateIndex
CREATE INDEX "customers_phone_idx" ON "customers"("phone");

-- CreateIndex
CREATE INDEX "customers_email_idx" ON "customers"("email");

-- CreateIndex
CREATE INDEX "addresses_customer_id_idx" ON "addresses"("customer_id");

-- CreateIndex
CREATE INDEX "addresses_postal_code_idx" ON "addresses"("postal_code");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_provider_number_key" ON "accounts"("provider", "number");

-- CreateIndex
CREATE INDEX "orders_customer_id_idx" ON "orders"("customer_id");

-- CreateIndex
CREATE INDEX "orders_service_address_id_idx" ON "orders"("service_address_id");

-- CreateIndex
CREATE INDEX "orders_account_id_idx" ON "orders"("account_id");

-- CreateIndex
CREATE INDEX "orders_agent_id_sale_date_idx" ON "orders"("agent_id", "sale_date");

-- CreateIndex
CREATE INDEX "orders_source_id_idx" ON "orders"("source_id");

-- CreateIndex
CREATE INDEX "orders_related_order_id_idx" ON "orders"("related_order_id");

-- CreateIndex
CREATE INDEX "orders_import_row_id_idx" ON "orders"("import_row_id");

-- CreateIndex
CREATE INDEX "orders_sale_date_idx" ON "orders"("sale_date");

-- CreateIndex
CREATE INDEX "orders_provider_order_number_idx" ON "orders"("provider", "order_number");

-- CreateIndex
CREATE INDEX "orders_service_status_install_date_idx" ON "orders"("service_status", "install_date");

-- CreateIndex
CREATE INDEX "orders_commission_status_install_date_idx" ON "orders"("commission_status", "install_date") WHERE (commission_status = ANY (ARRAY['missing'::commission_status, 'disputed'::commission_status]));

-- CreateIndex
CREATE INDEX "order_lines_order_id_idx" ON "order_lines"("order_id");

-- CreateIndex
CREATE INDEX "order_lines_product_id_idx" ON "order_lines"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_events_idempotency_key_key" ON "service_events"("idempotency_key");

-- CreateIndex
CREATE INDEX "service_events_order_id_occurred_at_idx" ON "service_events"("order_id", "occurred_at");

-- CreateIndex
CREATE INDEX "service_events_policy_version_idx" ON "service_events"("policy_version");

-- CreateIndex
CREATE UNIQUE INDEX "payout_events_idempotency_key_key" ON "payout_events"("idempotency_key");

-- CreateIndex
CREATE INDEX "payout_events_order_id_occurred_at_idx" ON "payout_events"("order_id", "occurred_at");

-- CreateIndex
CREATE INDEX "payout_events_policy_version_idx" ON "payout_events"("policy_version");

-- CreateIndex
CREATE INDEX "exceptions_import_row_id_idx" ON "exceptions"("import_row_id");

-- CreateIndex
CREATE INDEX "exceptions_assignee_id_idx" ON "exceptions"("assignee_id");

-- CreateIndex
CREATE INDEX "exceptions_status_rule_code_idx" ON "exceptions"("status", "rule_code");

-- CreateIndex
CREATE UNIQUE INDEX "exceptions_one_open_per_rule" ON "exceptions"("order_id", "rule_code") WHERE (status = ANY (ARRAY['open'::exception_status, 'in_progress'::exception_status])) AND (deleted_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "imports_active_file_hash" ON "imports"("file_hash") WHERE (status <> ALL (ARRAY['failed'::import_status, 'rolled_back'::import_status]));

-- CreateIndex
CREATE UNIQUE INDEX "import_rows_import_id_row_number_key" ON "import_rows"("import_id", "row_number");

-- CreateIndex
CREATE INDEX "audit_log_entity_entity_id_at_idx" ON "audit_log"("entity", "entity_id", "at");

-- CreateIndex
CREATE INDEX "audit_log_actor_id_at_idx" ON "audit_log"("actor_id", "at");

-- CreateIndex
CREATE INDEX "outbox_published_at_created_at_idx" ON "outbox"("published_at", "created_at");

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_aliases" ADD CONSTRAINT "agent_aliases_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_aliases" ADD CONSTRAINT "product_aliases_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_service_address_id_fkey" FOREIGN KEY ("service_address_id") REFERENCES "addresses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "lead_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_related_order_id_fkey" FOREIGN KEY ("related_order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_import_row_id_fkey" FOREIGN KEY ("import_row_id") REFERENCES "import_rows"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_events" ADD CONSTRAINT "service_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_events" ADD CONSTRAINT "service_events_policy_version_fkey" FOREIGN KEY ("policy_version") REFERENCES "policy_versions"("version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_events" ADD CONSTRAINT "payout_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_events" ADD CONSTRAINT "payout_events_policy_version_fkey" FOREIGN KEY ("policy_version") REFERENCES "policy_versions"("version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_import_row_id_fkey" FOREIGN KEY ("import_row_id") REFERENCES "import_rows"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exceptions" ADD CONSTRAINT "exceptions_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "imports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Rules that the Prisma schema cannot express.

CREATE UNIQUE INDEX "users_active_email" ON "users" (lower("email")) WHERE "deleted_at" IS NULL;

ALTER TABLE "customers"
  ADD CONSTRAINT "customers_name_matches_type" CHECK (
    ("type" = 'person' AND "last_name" IS NOT NULL) OR ("type" = 'business' AND "legal_name" IS NOT NULL)
  ),
  ADD CONSTRAINT "customers_phone_e164" CHECK ("phone" ~ '^\+[1-9][0-9]{7,14}$');

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_install_after_sale" CHECK ("install_date" >= "sale_date"),
  ADD CONSTRAINT "orders_link_complete" CHECK (("related_order_id" IS NULL) = ("link_type" IS NULL)),
  ADD CONSTRAINT "orders_link_not_self" CHECK ("related_order_id" <> "id");

ALTER TABLE "order_lines"
  ADD CONSTRAINT "order_lines_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "order_lines_price_not_negative" CHECK ("monthly_price_cents" >= 0);

ALTER TABLE "service_events"
  ADD CONSTRAINT "service_events_forced_reason" CHECK (NOT "forced" OR btrim(coalesce("reason", '')) <> '');
ALTER TABLE "payout_events"
  ADD CONSTRAINT "payout_events_forced_reason" CHECK (NOT "forced" OR btrim(coalesce("reason", '')) <> '');

CREATE FUNCTION "reject_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed', TG_OP, TG_TABLE_NAME;
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  -- History: rows can only be added.
  FOREACH t IN ARRAY ARRAY['service_events', 'payout_events', 'audit_log', 'policy_versions'] LOOP
    EXECUTE format('CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_change()', t);
  END LOOP;
  -- Business data: soft delete only.
  FOREACH t IN ARRAY ARRAY[
    'users', 'roles', 'agents', 'agent_aliases', 'lead_sources', 'products', 'product_aliases', 'customers',
    'addresses', 'accounts', 'orders', 'order_lines', 'exceptions', 'imports', 'import_rows'
  ] LOOP
    EXECUTE format('CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_change()', t);
  END LOOP;
END;
$$;
