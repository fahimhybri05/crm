-- AlterTable
ALTER TABLE `agent_application_notes` ADD COLUMN `purged_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `agent_applications` ADD COLUMN `purged_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `customers` ADD COLUMN `purged_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `extraction_runs` ADD COLUMN `purged_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `import_rows` ADD COLUMN `purged_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `imports` ADD COLUMN `purged_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `lead_notes` ADD COLUMN `purged_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `leads` ADD COLUMN `purged_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `notes` ADD COLUMN `purged_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `stored_files` ADD COLUMN `purged_at` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `agent_applications_purged_at_updated_at_idx` ON `agent_applications`(`purged_at`, `updated_at`);

-- CreateIndex
CREATE INDEX `customers_purged_at_updated_at_idx` ON `customers`(`purged_at`, `updated_at`);

-- CreateIndex
CREATE INDEX `leads_purged_at_updated_at_idx` ON `leads`(`purged_at`, `updated_at`);

-- CreateIndex
CREATE INDEX `stored_files_purged_at_created_at_idx` ON `stored_files`(`purged_at`, `created_at`);

-- AlterTable
ALTER TABLE `import_rows` ADD COLUMN `order_id` CHAR(36) NULL;

-- CreateIndex
CREATE INDEX `imports_purged_at_created_at_idx` ON `imports`(`purged_at`, `created_at`);

-- CreateIndex
CREATE INDEX `import_rows_order_id_idx` ON `import_rows`(`order_id`);

-- AddForeignKey
ALTER TABLE `import_rows` ADD CONSTRAINT `import_rows_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Retention purge (ADR 0013). Notes and extraction runs stay history: no delete, and the only
-- update allowed is the purge itself, once, which sets purged_at and empties the personal columns.
-- Every other column must stay as it was.
DROP TRIGGER `lead_notes_no_update`;
CREATE TRIGGER `lead_notes_purge_only` BEFORE UPDATE ON `lead_notes` FOR EACH ROW BEGIN IF NOT (OLD.`purged_at` IS NULL AND NEW.`purged_at` IS NOT NULL AND NEW.`id` <=> OLD.`id` AND NEW.`lead_id` <=> OLD.`lead_id` AND NEW.`created_at` <=> OLD.`created_at` AND NEW.`created_by` <=> OLD.`created_by` AND NEW.`body` = '') THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on lead_notes is not allowed'; END IF; END;

DROP TRIGGER `agent_application_notes_no_update`;
CREATE TRIGGER `agent_application_notes_purge_only` BEFORE UPDATE ON `agent_application_notes` FOR EACH ROW BEGIN IF NOT (OLD.`purged_at` IS NULL AND NEW.`purged_at` IS NOT NULL AND NEW.`id` <=> OLD.`id` AND NEW.`application_id` <=> OLD.`application_id` AND NEW.`created_at` <=> OLD.`created_at` AND NEW.`created_by` <=> OLD.`created_by` AND NEW.`body` = '') THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on agent_application_notes is not allowed'; END IF; END;

DROP TRIGGER `extraction_runs_no_update`;
CREATE TRIGGER `extraction_runs_purge_only` BEFORE UPDATE ON `extraction_runs` FOR EACH ROW BEGIN IF NOT (OLD.`purged_at` IS NULL AND NEW.`purged_at` IS NOT NULL AND NEW.`id` <=> OLD.`id` AND NEW.`item_id` <=> OLD.`item_id` AND NEW.`file_id` <=> OLD.`file_id` AND NEW.`method` <=> OLD.`method` AND NEW.`template` <=> OLD.`template` AND NEW.`parser_version` <=> OLD.`parser_version` AND NEW.`created_at` <=> OLD.`created_at` AND NEW.`deleted_at` <=> OLD.`deleted_at` AND NEW.`created_by` <=> OLD.`created_by` AND NEW.`version` <=> OLD.`version` AND NEW.`text` = '' AND JSON_LENGTH(NEW.`fields`) = 0) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on extraction_runs is not allowed'; END IF; END;

-- The status lookup log holds hashes only and is cleaned every day. Rows are never changed, and a
-- row younger than 7 days (the shortest period Business rules allow) is never deleted.
DROP TRIGGER `status_lookups_no_delete`;
CREATE TRIGGER `status_lookups_delete_when_old` BEFORE DELETE ON `status_lookups` FOR EACH ROW BEGIN IF OLD.`created_at` >= UTC_TIMESTAMP(3) - INTERVAL 7 DAY THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on status_lookups is not allowed for a row younger than 7 days'; END IF; END;

-- Purging starts with the Super Admin only.
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT r.`id`, 'retention.purge' FROM `roles` r WHERE r.`code` = 'super_admin';

-- A purged lead keeps its row with a blank phone; every other lead still needs a valid one.
ALTER TABLE `leads` DROP CHECK `leads_phone_is_e164`;
ALTER TABLE `leads` ADD CONSTRAINT `leads_phone_is_e164` CHECK ((`purged_at` IS NOT NULL AND `phone` = '') OR REGEXP_LIKE(`phone`, '^\\+[1-9][0-9]{6,14}$', 'c'));
