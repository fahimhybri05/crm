-- CreateTable
CREATE TABLE `agent_applications` (
    `id` CHAR(36) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(20) NOT NULL,
    `email` VARCHAR(254) NOT NULL,
    `city` VARCHAR(191) NULL,
    `experience` TEXT NULL,
    `message` TEXT NULL,
    `search_text` TEXT NOT NULL,
    `source_page` TEXT NULL,
    `consent_text` TEXT NOT NULL,
    `consent_at` DATETIME(3) NOT NULL,
    `status` ENUM('new', 'reviewing', 'interview', 'accepted', 'declined') NOT NULL DEFAULT 'new',
    `assigned_user_id` CHAR(36) NULL,
    `agent_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `agent_applications_status_created_at_idx`(`status`, `created_at`),
    INDEX `agent_applications_assigned_user_id_idx`(`assigned_user_id`),
    UNIQUE INDEX `agent_applications_agent_id_key`(`agent_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `agent_application_notes` (
    `id` CHAR(36) NOT NULL,
    `application_id` CHAR(36) NOT NULL,
    `body` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NOT NULL,

    INDEX `agent_application_notes_application_id_created_at_idx`(`application_id`, `created_at`),
    INDEX `agent_application_notes_created_by_idx`(`created_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `status_lookups` (
    `id` CHAR(36) NOT NULL,
    `account_hash` CHAR(64) NOT NULL,
    `client_hash` CHAR(64) NOT NULL,
    `found` BOOLEAN NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NOT NULL,

    INDEX `status_lookups_account_hash_created_at_idx`(`account_hash`, `created_at`),
    INDEX `status_lookups_client_hash_created_at_idx`(`client_hash`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `agent_applications` ADD CONSTRAINT `agent_applications_assigned_user_id_fkey` FOREIGN KEY (`assigned_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agent_applications` ADD CONSTRAINT `agent_applications_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agent_application_notes` ADD CONSTRAINT `agent_application_notes_application_id_fkey` FOREIGN KEY (`application_id`) REFERENCES `agent_applications`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agent_application_notes` ADD CONSTRAINT `agent_application_notes_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Applications are soft-deleted only; notes and lookups are never changed.
ALTER TABLE `agent_applications` ADD CONSTRAINT `agent_applications_version_positive` CHECK (`version` > 0);
CREATE TRIGGER `agent_applications_no_delete` BEFORE DELETE ON `agent_applications` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on agent_applications is not allowed'; END;
CREATE TRIGGER `agent_application_notes_no_update` BEFORE UPDATE ON `agent_application_notes` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on agent_application_notes is not allowed'; END;
CREATE TRIGGER `agent_application_notes_no_delete` BEFORE DELETE ON `agent_application_notes` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on agent_application_notes is not allowed'; END;
CREATE TRIGGER `status_lookups_no_update` BEFORE UPDATE ON `status_lookups` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on status_lookups is not allowed'; END;
CREATE TRIGGER `status_lookups_no_delete` BEFORE DELETE ON `status_lookups` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on status_lookups is not allowed'; END;

-- The applicant inbox starts with the roles that manage leads and settings; auditors read it.
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT r.`id`, p.`permission`
FROM `roles` r
CROSS JOIN (SELECT 'applicants.view' AS `permission` UNION ALL SELECT 'applicants.manage') p
WHERE r.`code` IN ('super_admin', 'admin');
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT r.`id`, 'applicants.view' FROM `roles` r WHERE r.`code` = 'auditor';
