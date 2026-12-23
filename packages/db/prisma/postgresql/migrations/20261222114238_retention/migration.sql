-- AlterTable
ALTER TABLE "agent_application_notes" ADD COLUMN     "purged_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "agent_applications" ADD COLUMN     "purged_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "purged_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "extraction_runs" ADD COLUMN     "purged_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "import_rows" ADD COLUMN     "purged_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "imports" ADD COLUMN     "purged_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "lead_notes" ADD COLUMN     "purged_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "purged_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "notes" ADD COLUMN     "purged_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "stored_files" ADD COLUMN     "purged_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "agent_applications_purged_at_updated_at_idx" ON "agent_applications"("purged_at", "updated_at");

-- CreateIndex
CREATE INDEX "customers_purged_at_updated_at_idx" ON "customers"("purged_at", "updated_at");

-- CreateIndex
CREATE INDEX "leads_purged_at_updated_at_idx" ON "leads"("purged_at", "updated_at");

-- CreateIndex
CREATE INDEX "stored_files_purged_at_created_at_idx" ON "stored_files"("purged_at", "created_at");

-- AlterTable
ALTER TABLE "import_rows" ADD COLUMN     "order_id" UUID;

-- CreateIndex
CREATE INDEX "imports_purged_at_created_at_idx" ON "imports"("purged_at", "created_at");

-- CreateIndex
CREATE INDEX "import_rows_order_id_idx" ON "import_rows"("order_id");

-- AddForeignKey
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Retention purge (ADR 0013). Notes and extraction runs stay history: no delete, and the only
-- update allowed is the purge itself, once: it sets purged_at and empties the columns named in
-- the trigger's arguments (to '' or an empty JSON object). updated_at may change with it; every
-- other column must stay as it was.
CREATE FUNCTION "allow_purge_only"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  col text;
BEGIN
  IF OLD."purged_at" IS NULL AND NEW."purged_at" IS NOT NULL
     AND (to_jsonb(NEW) - TG_ARGV - 'purged_at' - 'updated_at') = (to_jsonb(OLD) - TG_ARGV - 'purged_at' - 'updated_at') THEN
    FOREACH col IN ARRAY TG_ARGV LOOP
      IF coalesce(to_jsonb(NEW) ->> col, '') NOT IN ('', '{}') THEN
        RAISE EXCEPTION 'UPDATE on % is not allowed', TG_TABLE_NAME;
      END IF;
    END LOOP;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'UPDATE on % is not allowed', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER append_only ON "lead_notes";
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "lead_notes" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER purge_only BEFORE UPDATE ON "lead_notes" FOR EACH ROW EXECUTE FUNCTION allow_purge_only('body');

DROP TRIGGER append_only ON "agent_application_notes";
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "agent_application_notes" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER purge_only BEFORE UPDATE ON "agent_application_notes" FOR EACH ROW EXECUTE FUNCTION allow_purge_only('body');

DROP TRIGGER append_only ON "extraction_runs";
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "extraction_runs" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER purge_only BEFORE UPDATE ON "extraction_runs" FOR EACH ROW EXECUTE FUNCTION allow_purge_only('text', 'fields');

-- The status lookup log holds hashes only and is cleaned every day. Rows are never changed, and a
-- row younger than 7 days (the shortest period Business rules allow) is never deleted, so a
-- lockout can not be cut short.
CREATE FUNCTION "allow_old_lookup_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."created_at" < now() - interval '7 days' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'DELETE on % is not allowed for a row younger than 7 days', TG_TABLE_NAME;
END;
$$;

DROP TRIGGER append_only ON "status_lookups";
CREATE TRIGGER no_update BEFORE UPDATE OR TRUNCATE ON "status_lookups" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER delete_when_old BEFORE DELETE ON "status_lookups" FOR EACH ROW EXECUTE FUNCTION allow_old_lookup_delete();

-- Purging starts with the Super Admin only.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'retention.purge' FROM "roles" r WHERE r."code" = 'super_admin'
ON CONFLICT DO NOTHING;

-- A purged lead keeps its row with a blank phone; every other lead still needs a valid one.
ALTER TABLE "leads" DROP CONSTRAINT "leads_phone_is_e164";
ALTER TABLE "leads" ADD CONSTRAINT "leads_phone_is_e164"
  CHECK (("purged_at" IS NOT NULL AND "phone" = '') OR "phone" ~ '^\+[1-9][0-9]{6,14}$');
