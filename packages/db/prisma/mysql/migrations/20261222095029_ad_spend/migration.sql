-- CreateTable
CREATE TABLE `ad_spend` (
    `id` CHAR(36) NOT NULL,
    `source_id` CHAR(36) NOT NULL,
    `month` DATE NOT NULL,
    `amount_cents` BIGINT NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `note` TEXT NULL,
    `live_key` VARCHAR(50) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `ad_spend_live_key_key`(`live_key`),
    INDEX `ad_spend_source_id_idx`(`source_id`),
    INDEX `ad_spend_month_idx`(`month`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `ad_spend` ADD CONSTRAINT `ad_spend_source_id_fkey` FOREIGN KEY (`source_id`) REFERENCES `lead_sources`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;


ALTER TABLE `ad_spend`
  ADD CONSTRAINT `ad_spend_amount_range` CHECK (`amount_cents` >= 0 AND `amount_cents` <= 1000000000),
  ADD CONSTRAINT `ad_spend_month_first_day` CHECK (DAYOFMONTH(`month`) = 1),
  ADD CONSTRAINT `ad_spend_version_positive` CHECK (`version` > 0);

CREATE TRIGGER `ad_spend_no_delete` BEFORE DELETE ON `ad_spend` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on ad_spend is not allowed'; END;

INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT r.`id`, p.`permission`
FROM `roles` r
CROSS JOIN (SELECT 'ad_spend.view' AS `permission` UNION ALL SELECT 'ad_spend.manage') p
WHERE r.`code` IN ('super_admin', 'admin', 'finance');
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT r.`id`, 'ad_spend.view' FROM `roles` r WHERE r.`code` = 'auditor';
