-- M9a: threaded order notes and the new-application email.

-- AlterTable
ALTER TABLE `notification_preferences` MODIFY `kind` ENUM('install_digest', 'status_changed', 'payout_paid', 'lead_assigned', 'lead_created', 'applicant_created') NOT NULL;

-- AlterTable
ALTER TABLE `notes` ADD COLUMN `parent_id` CHAR(36) NULL;

-- CreateIndex
CREATE INDEX `notes_parent_id_idx` ON `notes`(`parent_id`);

-- AddForeignKey
ALTER TABLE `notes` ADD CONSTRAINT `notes_parent_id_fkey` FOREIGN KEY (`parent_id`) REFERENCES `notes`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A note never answers itself.
ALTER TABLE `notes` ADD CONSTRAINT `notes_parent_is_other` CHECK (`parent_id` IS NULL OR `parent_id` <> `id`);
