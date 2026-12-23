-- M9a: threaded order notes and the new-application email.

-- AlterEnum
ALTER TYPE "notification_kind" ADD VALUE 'applicant_created';

-- AlterTable
ALTER TABLE "notes" ADD COLUMN "parent_id" UUID;

-- CreateIndex
CREATE INDEX "notes_parent_id_idx" ON "notes"("parent_id");

-- AddForeignKey
ALTER TABLE "notes" ADD CONSTRAINT "notes_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A note never answers itself.
ALTER TABLE "notes" ADD CONSTRAINT "notes_parent_is_other" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
