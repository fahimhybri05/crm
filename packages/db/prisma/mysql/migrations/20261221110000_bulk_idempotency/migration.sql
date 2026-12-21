-- CreateTable
CREATE TABLE `idempotent_requests` (
    `id` CHAR(36) NOT NULL,
    `key` VARCHAR(191) NOT NULL,
    `request_hash` CHAR(64) NOT NULL,
    `response` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `idempotent_requests_key_key`(`key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;


-- Stored answers are kept: soft delete only.
CREATE TRIGGER `idempotent_requests_no_delete` BEFORE DELETE ON `idempotent_requests` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on idempotent_requests is not allowed'; END;

-- Filters by order type, and lets the worker find untyped orders without a full scan.
CREATE INDEX `orders_order_type_idx` ON `orders`(`order_type`);
