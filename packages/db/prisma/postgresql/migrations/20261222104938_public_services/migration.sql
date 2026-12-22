-- CreateEnum
CREATE TYPE "applicant_status" AS ENUM ('new', 'reviewing', 'interview', 'accepted', 'declined');

-- CreateTable
CREATE TABLE "agent_applications" (
    "id" UUID NOT NULL,
    "name" VARCHAR(191) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "city" VARCHAR(191),
    "experience" TEXT,
    "message" TEXT,
    "search_text" TEXT NOT NULL,
    "source_page" TEXT,
    "consent_text" TEXT NOT NULL,
    "consent_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "applicant_status" NOT NULL DEFAULT 'new',
    "assigned_user_id" UUID,
    "agent_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "agent_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_application_notes" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "agent_application_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "status_lookups" (
    "id" UUID NOT NULL,
    "account_hash" CHAR(64) NOT NULL,
    "client_hash" CHAR(64) NOT NULL,
    "found" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "status_lookups_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_applications_status_created_at_idx" ON "agent_applications"("status", "created_at");

-- CreateIndex
CREATE INDEX "agent_applications_assigned_user_id_idx" ON "agent_applications"("assigned_user_id");

-- CreateIndex
-- One application per agent; NULLs (no agent yet) do not conflict.
CREATE UNIQUE INDEX "agent_applications_agent_id_key" ON "agent_applications"("agent_id");

-- CreateIndex
CREATE INDEX "agent_application_notes_application_id_created_at_idx" ON "agent_application_notes"("application_id", "created_at");

-- CreateIndex
CREATE INDEX "agent_application_notes_created_by_idx" ON "agent_application_notes"("created_by");

-- CreateIndex
CREATE INDEX "status_lookups_account_hash_created_at_idx" ON "status_lookups"("account_hash", "created_at");

-- CreateIndex
CREATE INDEX "status_lookups_client_hash_created_at_idx" ON "status_lookups"("client_hash", "created_at");

-- AddForeignKey
ALTER TABLE "agent_applications" ADD CONSTRAINT "agent_applications_assigned_user_id_fkey" FOREIGN KEY ("assigned_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_applications" ADD CONSTRAINT "agent_applications_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_application_notes" ADD CONSTRAINT "agent_application_notes_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "agent_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_application_notes" ADD CONSTRAINT "agent_application_notes_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Applications are soft-deleted only; notes and lookups are never changed.
ALTER TABLE "agent_applications" ADD CONSTRAINT "agent_applications_version_positive" CHECK ("version" > 0);
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "agent_applications" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "agent_application_notes" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "status_lookups" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- The applicant inbox starts with the roles that manage leads and settings; auditors read it.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", p."permission"
FROM "roles" r
CROSS JOIN (VALUES ('applicants.view'), ('applicants.manage')) AS p("permission")
WHERE r."code" IN ('super_admin', 'admin')
ON CONFLICT DO NOTHING;
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'applicants.view' FROM "roles" r WHERE r."code" = 'auditor'
ON CONFLICT DO NOTHING;
