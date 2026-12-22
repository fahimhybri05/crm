-- CreateTable
CREATE TABLE `stored_files` (
    `id` CHAR(36) NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `byte_size` INTEGER NOT NULL,
    `mime_type` VARCHAR(100) NOT NULL,
    `original_name` VARCHAR(500) NOT NULL,
    `storage_key` VARCHAR(200) NOT NULL,
    `order_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `stored_files_storage_key_key`(`storage_key`),
    INDEX `stored_files_sha256_idx`(`sha256`),
    INDEX `stored_files_order_id_idx`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `upload_batches` (
    `id` CHAR(36) NOT NULL,
    `agent_id` CHAR(36) NULL,
    `source_id` CHAR(36) NULL,
    `sale_date` DATE NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `upload_batches_agent_id_idx`(`agent_id`),
    INDEX `upload_batches_source_id_idx`(`source_id`),
    INDEX `upload_batches_created_by_idx`(`created_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `agreement_items` (
    `id` CHAR(36) NOT NULL,
    `batch_id` CHAR(36) NOT NULL,
    `file_id` CHAR(36) NOT NULL,
    `status` ENUM('processing', 'extracted', 'needs_review', 'duplicate', 'failed', 'confirmed', 'skipped') NOT NULL DEFAULT 'processing',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `locked_until` DATETIME(3) NULL,
    `error` VARCHAR(500) NULL,
    `fields` JSON NULL,
    `hint` JSON NULL,
    `same_file_as` CHAR(36) NULL,
    `duplicate_order_id` CHAR(36) NULL,
    `order_id` CHAR(36) NULL,
    `purge_after` DATE NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `agreement_items_batch_id_idx`(`batch_id`),
    INDEX `agreement_items_file_id_idx`(`file_id`),
    INDEX `agreement_items_status_locked_until_idx`(`status`, `locked_until`),
    INDEX `agreement_items_duplicate_order_id_idx`(`duplicate_order_id`),
    INDEX `agreement_items_order_id_idx`(`order_id`),
    INDEX `agreement_items_purge_after_idx`(`purge_after`),
    INDEX `agreement_items_created_by_idx`(`created_by`),
    INDEX `agreement_items_same_file_as_idx`(`same_file_as`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `extraction_runs` (
    `id` CHAR(36) NOT NULL,
    `item_id` CHAR(36) NOT NULL,
    `file_id` CHAR(36) NOT NULL,
    `method` ENUM('text', 'ocr') NOT NULL,
    `template` VARCHAR(40) NOT NULL,
    `parser_version` INTEGER NOT NULL,
    `text` LONGTEXT NOT NULL,
    `fields` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `extraction_runs_item_id_idx`(`item_id`),
    INDEX `extraction_runs_file_id_idx`(`file_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `stored_files` ADD CONSTRAINT `stored_files_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `upload_batches` ADD CONSTRAINT `upload_batches_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `upload_batches` ADD CONSTRAINT `upload_batches_source_id_fkey` FOREIGN KEY (`source_id`) REFERENCES `lead_sources`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agreement_items` ADD CONSTRAINT `agreement_items_batch_id_fkey` FOREIGN KEY (`batch_id`) REFERENCES `upload_batches`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agreement_items` ADD CONSTRAINT `agreement_items_file_id_fkey` FOREIGN KEY (`file_id`) REFERENCES `stored_files`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agreement_items` ADD CONSTRAINT `agreement_items_duplicate_order_id_fkey` FOREIGN KEY (`duplicate_order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agreement_items` ADD CONSTRAINT `agreement_items_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `extraction_runs` ADD CONSTRAINT `extraction_runs_item_id_fkey` FOREIGN KEY (`item_id`) REFERENCES `agreement_items`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `extraction_runs` ADD CONSTRAINT `extraction_runs_file_id_fkey` FOREIGN KEY (`file_id`) REFERENCES `stored_files`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Invariants the application also enforces.
ALTER TABLE `stored_files`
  ADD CONSTRAINT `stored_files_sha256_is_hex` CHECK (REGEXP_LIKE(`sha256`, '^[0-9a-f]{64}$', 'c')),
  ADD CONSTRAINT `stored_files_size_positive` CHECK (`byte_size` > 0);
ALTER TABLE `agreement_items`
  ADD CONSTRAINT `agreement_items_confirmed_has_order` CHECK ((`status` = 'confirmed') = (`order_id` IS NOT NULL)),
  ADD CONSTRAINT `agreement_items_attempts_not_negative` CHECK (`attempts` >= 0);

CREATE TRIGGER `stored_files_no_delete` BEFORE DELETE ON `stored_files` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on stored_files is not allowed'; END;
CREATE TRIGGER `upload_batches_no_delete` BEFORE DELETE ON `upload_batches` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on upload_batches is not allowed'; END;
CREATE TRIGGER `agreement_items_no_delete` BEFORE DELETE ON `agreement_items` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on agreement_items is not allowed'; END;
CREATE TRIGGER `extraction_runs_no_update` BEFORE UPDATE ON `extraction_runs` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on extraction_runs is not allowed'; END;
CREATE TRIGGER `extraction_runs_no_delete` BEFORE DELETE ON `extraction_runs` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on extraction_runs is not allowed'; END;

-- New permissions. Only Super Admin deletes orders (spec G17); every role that creates orders
-- may download the agreements of the orders it can see.
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT r.`id`, 'orders.delete' FROM `roles` r WHERE r.`code` = 'super_admin';
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT DISTINCT rp.`role_id`, 'files.download'
FROM `role_permissions` rp
WHERE rp.`permission` IN ('orders.create', 'customers.unmask');
