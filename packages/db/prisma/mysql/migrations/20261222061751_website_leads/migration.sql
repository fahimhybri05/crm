-- AlterTable
ALTER TABLE `outbox` ADD COLUMN `last_error` TEXT NULL,
    ADD COLUMN `next_attempt_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD COLUMN `status` ENUM('pending', 'sent', 'skipped', 'failed') NOT NULL DEFAULT 'pending';

-- AlterTable
ALTER TABLE `user_access` ADD COLUMN `can_view_leads` BOOLEAN NULL;

-- CreateTable
CREATE TABLE `lead_statuses` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `stage` ENUM('new', 'working', 'converted', 'closed') NOT NULL,
    `default_for` ENUM('new', 'working', 'converted', 'closed') NULL,
    `tone` ENUM('neutral', 'good', 'warning', 'critical') NOT NULL DEFAULT 'neutral',
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `lead_statuses_code_key`(`code`),
    UNIQUE INDEX `lead_statuses_default_for_key`(`default_for`),
    INDEX `lead_statuses_stage_idx`(`stage`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `leads` (
    `id` CHAR(36) NOT NULL,
    `channel` ENUM('website', 'manual') NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NULL,
    `address` TEXT NULL,
    `postal_code` VARCHAR(191) NULL,
    `service_interest` VARCHAR(191) NULL,
    `message` TEXT NULL,
    `search_text` TEXT NOT NULL,
    `source_page` TEXT NULL,
    `utm_source` VARCHAR(191) NULL,
    `utm_medium` VARCHAR(191) NULL,
    `utm_campaign` VARCHAR(191) NULL,
    `utm_term` VARCHAR(191) NULL,
    `utm_content` VARCHAR(191) NULL,
    `referrer` TEXT NULL,
    `consent_text` TEXT NULL,
    `consent_at` DATETIME(3) NULL,
    `status_id` CHAR(36) NOT NULL,
    `assigned_user_id` CHAR(36) NULL,
    `follow_up_on` DATE NULL,
    `converted_order_id` CHAR(36) NULL,
    `converted_at` DATETIME(3) NULL,
    `duplicate_of_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `leads_converted_order_id_key`(`converted_order_id`),
    INDEX `leads_status_id_idx`(`status_id`),
    INDEX `leads_assigned_user_id_idx`(`assigned_user_id`),
    INDEX `leads_duplicate_of_id_idx`(`duplicate_of_id`),
    INDEX `leads_phone_created_at_idx`(`phone`, `created_at`),
    INDEX `leads_email_created_at_idx`(`email`, `created_at`),
    INDEX `leads_follow_up_on_idx`(`follow_up_on`),
    INDEX `leads_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `lead_notes` (
    `id` CHAR(36) NOT NULL,
    `lead_id` CHAR(36) NOT NULL,
    `body` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NOT NULL,

    INDEX `lead_notes_lead_id_created_at_idx`(`lead_id`, `created_at`),
    INDEX `lead_notes_created_by_idx`(`created_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `pricing_plans` (
    `id` CHAR(36) NOT NULL,
    `category` ENUM('internet', 'tv', 'bundle', 'business_internet', 'home_internet_5g', 'mobile', 'home_phone') NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `label` VARCHAR(191) NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `monthly_price_cents` BIGINT NOT NULL,
    `promo_price_cents` BIGINT NULL,
    `promo_ends_on` DATE NULL,
    `features` JSON NOT NULL,
    `badge` VARCHAR(191) NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `valid_until` DATE NULL,
    `product_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `pricing_plans_category_sort_order_idx`(`category`, `sort_order`),
    INDEX `pricing_plans_product_id_idx`(`product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `site_settings_versions` (
    `version` INTEGER NOT NULL,
    `settings` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NOT NULL,

    PRIMARY KEY (`version`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateIndex
CREATE INDEX `outbox_status_next_attempt_at_idx` ON `outbox`(`status`, `next_attempt_at`);

-- AddForeignKey
ALTER TABLE `leads` ADD CONSTRAINT `leads_status_id_fkey` FOREIGN KEY (`status_id`) REFERENCES `lead_statuses`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `leads` ADD CONSTRAINT `leads_assigned_user_id_fkey` FOREIGN KEY (`assigned_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `leads` ADD CONSTRAINT `leads_converted_order_id_fkey` FOREIGN KEY (`converted_order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `leads` ADD CONSTRAINT `leads_duplicate_of_id_fkey` FOREIGN KEY (`duplicate_of_id`) REFERENCES `leads`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `lead_notes` ADD CONSTRAINT `lead_notes_lead_id_fkey` FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `lead_notes` ADD CONSTRAINT `lead_notes_created_by_fkey` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `pricing_plans` ADD CONSTRAINT `pricing_plans_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;



-- Invariants the application also enforces.
ALTER TABLE `leads`
  ADD CONSTRAINT `leads_phone_is_e164` CHECK (REGEXP_LIKE(`phone`, '^\\+[1-9][0-9]{6,14}$', 'c')),
  ADD CONSTRAINT `leads_email_lowercase` CHECK (`email` IS NULL OR `email` = LOWER(`email`)),
  ADD CONSTRAINT `leads_converted_together` CHECK ((`converted_order_id` IS NULL) = (`converted_at` IS NULL));
ALTER TABLE `pricing_plans`
  ADD CONSTRAINT `pricing_plans_price_not_negative` CHECK (`monthly_price_cents` >= 0),
  ADD CONSTRAINT `pricing_plans_promo_not_negative` CHECK (`promo_price_cents` IS NULL OR `promo_price_cents` >= 0),
  ADD CONSTRAINT `pricing_plans_currency_code` CHECK (REGEXP_LIKE(`currency`, '^[A-Z]{3}$', 'c'));
ALTER TABLE `site_settings_versions`
  ADD CONSTRAINT `site_settings_versions_positive` CHECK (`version` > 0);
ALTER TABLE `outbox`
  ADD CONSTRAINT `outbox_attempts_not_negative` CHECK (`attempts` >= 0);

CREATE TRIGGER `lead_statuses_no_delete` BEFORE DELETE ON `lead_statuses` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on lead_statuses is not allowed'; END;
CREATE TRIGGER `leads_no_delete` BEFORE DELETE ON `leads` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on leads is not allowed'; END;
CREATE TRIGGER `leads_not_own_duplicate_insert` BEFORE INSERT ON `leads` FOR EACH ROW BEGIN IF NEW.`duplicate_of_id` = NEW.`id` THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A lead cannot be a duplicate of itself'; END IF; END;
CREATE TRIGGER `leads_not_own_duplicate_update` BEFORE UPDATE ON `leads` FOR EACH ROW BEGIN IF NEW.`duplicate_of_id` = NEW.`id` THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A lead cannot be a duplicate of itself'; END IF; END;
CREATE TRIGGER `pricing_plans_no_delete` BEFORE DELETE ON `pricing_plans` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on pricing_plans is not allowed'; END;
CREATE TRIGGER `lead_notes_no_update` BEFORE UPDATE ON `lead_notes` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on lead_notes is not allowed'; END;
CREATE TRIGGER `lead_notes_no_delete` BEFORE DELETE ON `lead_notes` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on lead_notes is not allowed'; END;
CREATE TRIGGER `site_settings_versions_no_update` BEFORE UPDATE ON `site_settings_versions` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on site_settings_versions is not allowed'; END;
CREATE TRIGGER `site_settings_versions_no_delete` BEFORE DELETE ON `site_settings_versions` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on site_settings_versions is not allowed'; END;

-- The starting lead statuses (spec §9.2) and the source of converted website leads.
INSERT IGNORE INTO `lead_statuses` (`id`, `code`, `name`, `stage`, `default_for`, `tone`, `sort_order`, `active`, `created_at`, `updated_at`, `created_by`) VALUES
  ('019b4500-0000-7000-8000-000000000001', 'new', 'New', 'new', 'new', 'warning', 10, true, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b4500-0000-7000-8000-000000000002', 'contacted', 'Contacted', 'working', 'working', 'neutral', 20, true, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b4500-0000-7000-8000-000000000003', 'follow_up', 'Follow up', 'working', NULL, 'neutral', 30, true, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b4500-0000-7000-8000-000000000004', 'converted', 'Converted', 'converted', 'converted', 'good', 40, true, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b4500-0000-7000-8000-000000000005', 'not_qualified', 'Not qualified', 'closed', 'closed', 'critical', 50, true, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b4500-0000-7000-8000-000000000006', 'not_interested', 'Not interested', 'closed', NULL, 'critical', 60, true, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001');
INSERT IGNORE INTO `lead_sources` (`id`, `code`, `name`, `active`, `created_at`, `updated_at`, `created_by`) VALUES
  ('019b4500-0000-7000-8000-000000000101', 'WEBSITE', 'Website', true, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001');

-- The leads inbox for Super Admin, Admin and Employee; the website editor for Super Admin only.
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT r.`id`, p.`permission`
FROM `roles` r
CROSS JOIN (SELECT 'leads.view' AS `permission` UNION ALL SELECT 'leads.manage') p
WHERE r.`code` IN ('super_admin', 'admin', 'employee');
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT r.`id`, 'cms.manage' FROM `roles` r WHERE r.`code` = 'super_admin';
