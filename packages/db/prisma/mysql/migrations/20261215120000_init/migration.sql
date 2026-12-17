-- CreateTable
CREATE TABLE `users` (
    `id` CHAR(36) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `display_name` VARCHAR(191) NOT NULL,
    `password_hash` VARCHAR(191) NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `roles` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `roles_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `role_permissions` (
    `role_id` CHAR(36) NOT NULL,
    `permission` VARCHAR(191) NOT NULL,

    PRIMARY KEY (`role_id`, `permission`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `user_roles` (
    `user_id` CHAR(36) NOT NULL,
    `role_id` CHAR(36) NOT NULL,

    INDEX `user_roles_role_id_idx`(`role_id`),
    PRIMARY KEY (`user_id`, `role_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `policy_versions` (
    `version` INTEGER NOT NULL,
    `effective_from` DATE NOT NULL,
    `config` JSON NOT NULL,
    `reason` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NOT NULL,

    INDEX `policy_versions_effective_from_idx`(`effective_from`),
    PRIMARY KEY (`version`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `agents` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `display_name` VARCHAR(191) NOT NULL,
    `team` VARCHAR(191) NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `agents_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `agent_aliases` (
    `id` CHAR(36) NOT NULL,
    `agent_id` CHAR(36) NOT NULL,
    `system` VARCHAR(191) NOT NULL,
    `alias` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `agent_aliases_agent_id_idx`(`agent_id`),
    UNIQUE INDEX `agent_aliases_system_alias_key`(`system`, `alias`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `lead_sources` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `lead_sources_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `products` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `category` VARCHAR(191) NOT NULL,
    `speed_mbps` INTEGER NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `products_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `product_aliases` (
    `id` CHAR(36) NOT NULL,
    `product_id` CHAR(36) NOT NULL,
    `alias` VARCHAR(191) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `product_aliases_alias_key`(`alias`),
    INDEX `product_aliases_product_id_idx`(`product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `customers` (
    `id` CHAR(36) NOT NULL,
    `type` ENUM('person', 'business') NOT NULL,
    `first_name` VARCHAR(191) NULL,
    `last_name` VARCHAR(191) NULL,
    `legal_name` VARCHAR(191) NULL,
    `phone` VARCHAR(191) NULL,
    `email` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `customers_phone_idx`(`phone`),
    INDEX `customers_email_idx`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `addresses` (
    `id` CHAR(36) NOT NULL,
    `customer_id` CHAR(36) NOT NULL,
    `unit` VARCHAR(191) NULL,
    `street` VARCHAR(191) NULL,
    `city` VARCHAR(191) NULL,
    `province` CHAR(2) NULL,
    `postal_code` VARCHAR(191) NULL,
    `raw_text` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `addresses_customer_id_idx`(`customer_id`),
    INDEX `addresses_postal_code_idx`(`postal_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `accounts` (
    `id` CHAR(36) NOT NULL,
    `provider` VARCHAR(191) NOT NULL DEFAULT 'rogers',
    `number` VARCHAR(191) NOT NULL,
    `type` ENUM('wireline', 'business', 'ban_5g', 'other') NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `accounts_provider_number_key`(`provider`, `number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `orders` (
    `id` CHAR(36) NOT NULL,
    `customer_id` CHAR(36) NOT NULL,
    `service_address_id` CHAR(36) NULL,
    `account_id` CHAR(36) NULL,
    `agent_id` CHAR(36) NOT NULL,
    `source_id` CHAR(36) NOT NULL,
    `related_order_id` CHAR(36) NULL,
    `link_type` ENUM('renewal', 'add_on') NULL,
    `import_row_id` CHAR(36) NULL,
    `provider` VARCHAR(191) NOT NULL DEFAULT 'rogers',
    `order_number` VARCHAR(191) NULL,
    `sale_date` DATE NOT NULL,
    `install_date` DATE NULL,
    `service_status` ENUM('draft', 'booked', 'scheduled', 'installed', 'cancelled', 'disconnected') NOT NULL DEFAULT 'draft',
    `commission_status` ENUM('not_due', 'expected', 'paid', 'missing', 'disputed', 'clawed_back', 'void') NOT NULL DEFAULT 'not_due',
    `is_renewal` BOOLEAN NOT NULL DEFAULT false,
    `ref_flag` BOOLEAN NULL,
    `attribution_rule` ENUM('folder', 'oasys_login', 'manual') NOT NULL,
    `portal_login` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `orders_customer_id_idx`(`customer_id`),
    INDEX `orders_service_address_id_idx`(`service_address_id`),
    INDEX `orders_account_id_idx`(`account_id`),
    INDEX `orders_agent_id_sale_date_idx`(`agent_id`, `sale_date`),
    INDEX `orders_source_id_idx`(`source_id`),
    INDEX `orders_related_order_id_idx`(`related_order_id`),
    INDEX `orders_import_row_id_idx`(`import_row_id`),
    INDEX `orders_sale_date_idx`(`sale_date`),
    INDEX `orders_provider_order_number_idx`(`provider`, `order_number`),
    INDEX `orders_service_status_install_date_idx`(`service_status`, `install_date`),
    INDEX `orders_commission_status_install_date_idx`(`commission_status`, `install_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `order_lines` (
    `id` CHAR(36) NOT NULL,
    `order_id` CHAR(36) NOT NULL,
    `product_id` CHAR(36) NOT NULL,
    `quantity` INTEGER NOT NULL DEFAULT 1,
    `is_base` BOOLEAN NOT NULL,
    `monthly_price_cents` BIGINT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `order_lines_order_id_idx`(`order_id`),
    INDEX `order_lines_product_id_idx`(`product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `service_events` (
    `id` CHAR(36) NOT NULL,
    `order_id` CHAR(36) NOT NULL,
    `from_status` ENUM('draft', 'booked', 'scheduled', 'installed', 'cancelled', 'disconnected') NULL,
    `to_status` ENUM('draft', 'booked', 'scheduled', 'installed', 'cancelled', 'disconnected') NOT NULL,
    `occurred_at` DATETIME(3) NOT NULL,
    `origin` ENUM('user', 'system', 'import', 'legacy_import') NOT NULL,
    `forced` BOOLEAN NOT NULL DEFAULT false,
    `reason` TEXT NULL,
    `policy_version` INTEGER NOT NULL,
    `idempotency_key` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NOT NULL,

    UNIQUE INDEX `service_events_idempotency_key_key`(`idempotency_key`),
    INDEX `service_events_order_id_occurred_at_idx`(`order_id`, `occurred_at`),
    INDEX `service_events_policy_version_idx`(`policy_version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `payout_events` (
    `id` CHAR(36) NOT NULL,
    `order_id` CHAR(36) NOT NULL,
    `from_status` ENUM('not_due', 'expected', 'paid', 'missing', 'disputed', 'clawed_back', 'void') NULL,
    `to_status` ENUM('not_due', 'expected', 'paid', 'missing', 'disputed', 'clawed_back', 'void') NOT NULL,
    `amount_cents` BIGINT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `pay_period` VARCHAR(191) NULL,
    `reference` VARCHAR(191) NULL,
    `legacy_value` VARCHAR(191) NULL,
    `occurred_at` DATETIME(3) NOT NULL,
    `origin` ENUM('user', 'system', 'import', 'legacy_import') NOT NULL,
    `forced` BOOLEAN NOT NULL DEFAULT false,
    `reason` TEXT NULL,
    `policy_version` INTEGER NOT NULL,
    `idempotency_key` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NOT NULL,

    UNIQUE INDEX `payout_events_idempotency_key_key`(`idempotency_key`),
    INDEX `payout_events_order_id_occurred_at_idx`(`order_id`, `occurred_at`),
    INDEX `payout_events_policy_version_idx`(`policy_version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `exceptions` (
    `id` CHAR(36) NOT NULL,
    `rule_code` VARCHAR(191) NOT NULL,
    `severity` ENUM('info', 'warning', 'error') NOT NULL,
    `status` ENUM('open', 'in_progress', 'resolved', 'ignored') NOT NULL DEFAULT 'open',
    `details` JSON NOT NULL,
    `order_id` CHAR(36) NULL,
    `import_row_id` CHAR(36) NULL,
    `assignee_id` CHAR(36) NULL,
    `resolution` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `exceptions_import_row_id_idx`(`import_row_id`),
    INDEX `exceptions_assignee_id_idx`(`assignee_id`),
    INDEX `exceptions_status_rule_code_idx`(`status`, `rule_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `imports` (
    `id` CHAR(36) NOT NULL,
    `file_name` VARCHAR(500) NOT NULL,
    `file_hash` CHAR(64) NOT NULL,
    `storage_key` VARCHAR(500) NOT NULL,
    `status` ENUM('uploaded', 'parsed', 'previewed', 'committing', 'committed', 'failed', 'rolled_back') NOT NULL DEFAULT 'uploaded',
    `mapping` JSON NOT NULL,
    `checkpoint_row` INTEGER NOT NULL DEFAULT 0,
    `committed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `import_rows` (
    `id` CHAR(36) NOT NULL,
    `import_id` CHAR(36) NOT NULL,
    `row_number` INTEGER NOT NULL,
    `status` ENUM('pending', 'valid', 'warning', 'error', 'committed') NOT NULL DEFAULT 'pending',
    `raw` JSON NOT NULL,
    `issues` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `import_rows_import_id_row_number_key`(`import_id`, `row_number`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `audit_log` (
    `id` CHAR(36) NOT NULL,
    `actor_id` CHAR(36) NOT NULL,
    `action` VARCHAR(191) NOT NULL,
    `entity` VARCHAR(191) NOT NULL,
    `entity_id` VARCHAR(191) NOT NULL,
    `diff` JSON NOT NULL,
    `ip` VARCHAR(45) NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `audit_log_entity_entity_id_at_idx`(`entity`, `entity_id`, `at`),
    INDEX `audit_log_actor_id_at_idx`(`actor_id`, `at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `outbox` (
    `id` CHAR(36) NOT NULL,
    `topic` VARCHAR(191) NOT NULL,
    `payload` JSON NOT NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `published_at` DATETIME(3) NULL,

    INDEX `outbox_published_at_created_at_idx`(`published_at`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_role_id_fkey` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agent_aliases` ADD CONSTRAINT `agent_aliases_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `product_aliases` ADD CONSTRAINT `product_aliases_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `addresses` ADD CONSTRAINT `addresses_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_customer_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_service_address_id_fkey` FOREIGN KEY (`service_address_id`) REFERENCES `addresses`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_account_id_fkey` FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_source_id_fkey` FOREIGN KEY (`source_id`) REFERENCES `lead_sources`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_related_order_id_fkey` FOREIGN KEY (`related_order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_import_row_id_fkey` FOREIGN KEY (`import_row_id`) REFERENCES `import_rows`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `order_lines` ADD CONSTRAINT `order_lines_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `order_lines` ADD CONSTRAINT `order_lines_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `service_events` ADD CONSTRAINT `service_events_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `service_events` ADD CONSTRAINT `service_events_policy_version_fkey` FOREIGN KEY (`policy_version`) REFERENCES `policy_versions`(`version`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `payout_events` ADD CONSTRAINT `payout_events_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `payout_events` ADD CONSTRAINT `payout_events_policy_version_fkey` FOREIGN KEY (`policy_version`) REFERENCES `policy_versions`(`version`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `exceptions` ADD CONSTRAINT `exceptions_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `exceptions` ADD CONSTRAINT `exceptions_import_row_id_fkey` FOREIGN KEY (`import_row_id`) REFERENCES `import_rows`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `exceptions` ADD CONSTRAINT `exceptions_assignee_id_fkey` FOREIGN KEY (`assignee_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `import_rows` ADD CONSTRAINT `import_rows_import_id_fkey` FOREIGN KEY (`import_id`) REFERENCES `imports`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Rules that the Prisma schema cannot express.

-- MySQL has no partial indexes. Each expression is NULL when the rule does not apply, and NULLs never collide.
-- Keep each index to a single expression: Prisma misreads the schema when one also lists a column.
CREATE UNIQUE INDEX `users_active_email` ON `users` ((CASE WHEN `deleted_at` IS NULL THEN lower(`email`) END));
CREATE UNIQUE INDEX `exceptions_one_open_per_rule` ON `exceptions` ((CASE WHEN `status` IN ('open', 'in_progress') AND `deleted_at` IS NULL THEN concat(`order_id`, ':', `rule_code`) END));
CREATE UNIQUE INDEX `imports_active_file_hash` ON `imports` ((CASE WHEN `status` NOT IN ('failed', 'rolled_back') THEN `file_hash` END));

ALTER TABLE `customers`
  ADD CONSTRAINT `customers_name_matches_type` CHECK (
    (`type` = 'person' AND `last_name` IS NOT NULL) OR (`type` = 'business' AND `legal_name` IS NOT NULL)
  ),
  ADD CONSTRAINT `customers_phone_e164` CHECK (REGEXP_LIKE(`phone`, '^[+][1-9][0-9]{7,14}$'));

ALTER TABLE `orders`
  ADD CONSTRAINT `orders_install_after_sale` CHECK (`install_date` >= `sale_date`),
  ADD CONSTRAINT `orders_link_complete` CHECK ((`related_order_id` IS NULL) = (`link_type` IS NULL)),
  ADD CONSTRAINT `orders_link_not_self` CHECK (`related_order_id` <> `id`);

ALTER TABLE `order_lines`
  ADD CONSTRAINT `order_lines_quantity_positive` CHECK (`quantity` > 0),
  ADD CONSTRAINT `order_lines_price_not_negative` CHECK (`monthly_price_cents` >= 0);

ALTER TABLE `service_events`
  ADD CONSTRAINT `service_events_forced_reason` CHECK (NOT `forced` OR trim(coalesce(`reason`, '')) <> '');
ALTER TABLE `payout_events`
  ADD CONSTRAINT `payout_events_forced_reason` CHECK (NOT `forced` OR trim(coalesce(`reason`, '')) <> '');

-- History: rows can only be added. MySQL triggers do not fire on TRUNCATE, so the app user must not have DROP.
CREATE TRIGGER `service_events_no_update` BEFORE UPDATE ON `service_events` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on service_events is not allowed'; END;
CREATE TRIGGER `service_events_no_delete` BEFORE DELETE ON `service_events` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on service_events is not allowed'; END;
CREATE TRIGGER `payout_events_no_update` BEFORE UPDATE ON `payout_events` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on payout_events is not allowed'; END;
CREATE TRIGGER `payout_events_no_delete` BEFORE DELETE ON `payout_events` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on payout_events is not allowed'; END;
CREATE TRIGGER `audit_log_no_update` BEFORE UPDATE ON `audit_log` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on audit_log is not allowed'; END;
CREATE TRIGGER `audit_log_no_delete` BEFORE DELETE ON `audit_log` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on audit_log is not allowed'; END;
CREATE TRIGGER `policy_versions_no_update` BEFORE UPDATE ON `policy_versions` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on policy_versions is not allowed'; END;
CREATE TRIGGER `policy_versions_no_delete` BEFORE DELETE ON `policy_versions` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on policy_versions is not allowed'; END;

-- Business data: soft delete only.
CREATE TRIGGER `users_no_delete` BEFORE DELETE ON `users` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on users is not allowed'; END;
CREATE TRIGGER `roles_no_delete` BEFORE DELETE ON `roles` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on roles is not allowed'; END;
CREATE TRIGGER `agents_no_delete` BEFORE DELETE ON `agents` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on agents is not allowed'; END;
CREATE TRIGGER `agent_aliases_no_delete` BEFORE DELETE ON `agent_aliases` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on agent_aliases is not allowed'; END;
CREATE TRIGGER `lead_sources_no_delete` BEFORE DELETE ON `lead_sources` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on lead_sources is not allowed'; END;
CREATE TRIGGER `products_no_delete` BEFORE DELETE ON `products` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on products is not allowed'; END;
CREATE TRIGGER `product_aliases_no_delete` BEFORE DELETE ON `product_aliases` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on product_aliases is not allowed'; END;
CREATE TRIGGER `customers_no_delete` BEFORE DELETE ON `customers` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on customers is not allowed'; END;
CREATE TRIGGER `addresses_no_delete` BEFORE DELETE ON `addresses` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on addresses is not allowed'; END;
CREATE TRIGGER `accounts_no_delete` BEFORE DELETE ON `accounts` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on accounts is not allowed'; END;
CREATE TRIGGER `orders_no_delete` BEFORE DELETE ON `orders` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on orders is not allowed'; END;
CREATE TRIGGER `order_lines_no_delete` BEFORE DELETE ON `order_lines` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on order_lines is not allowed'; END;
CREATE TRIGGER `exceptions_no_delete` BEFORE DELETE ON `exceptions` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on exceptions is not allowed'; END;
CREATE TRIGGER `imports_no_delete` BEFORE DELETE ON `imports` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on imports is not allowed'; END;
CREATE TRIGGER `import_rows_no_delete` BEFORE DELETE ON `import_rows` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on import_rows is not allowed'; END;
