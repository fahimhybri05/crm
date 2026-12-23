-- Inspire commission statement reconciliation (0.27.0, ADR 0015).
-- Additive only: three new tables and one permission grant.
-- CreateTable
CREATE TABLE `reconciliation_mappings` (
    `id` CHAR(36) NOT NULL,
    `sender` VARCHAR(100) NOT NULL,
    `columns` JSON NOT NULL,
    `header_row` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `reconciliation_mappings_sender_key`(`sender`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `reconciliation_imports` (
    `id` CHAR(36) NOT NULL,
    `sender` VARCHAR(100) NOT NULL,
    `provider` VARCHAR(191) NOT NULL DEFAULT 'rogers',
    `month` DATE NOT NULL,
    `file_id` CHAR(36) NOT NULL,
    `status` ENUM('mapping', 'previewed', 'applied') NOT NULL DEFAULT 'mapping',
    `columns` JSON NULL,
    `header_row` INTEGER NULL,
    `applied_at` DATETIME(3) NULL,
    `applied_by` CHAR(36) NULL,
    `result` JSON NULL,
    `counts` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `reconciliation_imports_month_provider_idx`(`month`, `provider`),
    INDEX `reconciliation_imports_file_id_idx`(`file_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `reconciliation_rows` (
    `id` CHAR(36) NOT NULL,
    `import_id` CHAR(36) NOT NULL,
    `row_number` INTEGER NOT NULL,
    `cells` JSON NOT NULL,
    `match` ENUM('account', 'order_number', 'phone', 'manual', 'none') NOT NULL DEFAULT 'none',
    `amount_cents` BIGINT NULL,
    `order_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `reconciliation_rows_import_id_match_idx`(`import_id`, `match`),
    INDEX `reconciliation_rows_order_id_idx`(`order_id`),
    UNIQUE INDEX `reconciliation_rows_import_id_row_number_key`(`import_id`, `row_number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `reconciliation_imports` ADD CONSTRAINT `reconciliation_imports_file_id_fkey` FOREIGN KEY (`file_id`) REFERENCES `stored_files`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `reconciliation_rows` ADD CONSTRAINT `reconciliation_rows_import_id_fkey` FOREIGN KEY (`import_id`) REFERENCES `reconciliation_imports`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `reconciliation_rows` ADD CONSTRAINT `reconciliation_rows_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Invariants the application also checks.
ALTER TABLE `reconciliation_mappings`
  ADD CONSTRAINT `reconciliation_mappings_header_row_valid` CHECK (`header_row` >= 0),
  ADD CONSTRAINT `reconciliation_mappings_sender_lower` CHECK (BINARY `sender` = BINARY LOWER(`sender`) AND `sender` <> '');
ALTER TABLE `reconciliation_imports`
  ADD CONSTRAINT `reconciliation_imports_month_is_month` CHECK (DAY(`month`) = 1),
  ADD CONSTRAINT `reconciliation_imports_header_row_valid` CHECK (`header_row` IS NULL OR `header_row` >= 0),
  ADD CONSTRAINT `reconciliation_imports_sender_lower` CHECK (BINARY `sender` = BINARY LOWER(`sender`) AND `sender` <> ''),
  ADD CONSTRAINT `reconciliation_imports_applied_consistent` CHECK ((`status` = 'applied') = (`applied_at` IS NOT NULL AND `applied_by` IS NOT NULL AND `result` IS NOT NULL));
ALTER TABLE `reconciliation_rows`
  ADD CONSTRAINT `reconciliation_rows_row_number_valid` CHECK (`row_number` >= 1),
  ADD CONSTRAINT `reconciliation_rows_match_has_order` CHECK ((`match` = 'none') = (`order_id` IS NULL));

-- Rows are soft-deleted only. Updates stay allowed: a manual match changes order_id, and a
-- retention purge blanks the cells.
CREATE TRIGGER `reconciliation_mappings_no_delete` BEFORE DELETE ON `reconciliation_mappings` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on reconciliation_mappings is not allowed'; END;
CREATE TRIGGER `reconciliation_imports_no_delete` BEFORE DELETE ON `reconciliation_imports` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on reconciliation_imports is not allowed'; END;
CREATE TRIGGER `reconciliation_rows_no_delete` BEFORE DELETE ON `reconciliation_rows` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on reconciliation_rows is not allowed'; END;

-- Reconciling statements starts with the Super Admin only.
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT r.`id`, 'commission.reconcile' FROM `roles` r WHERE r.`code` = 'super_admin';
