-- AlterTable
ALTER TABLE `agents` ADD COLUMN `earns_payout` BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE `orders` ADD COLUMN `commission_rev` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `commission_synced_version` INTEGER NULL;

-- AlterTable
ALTER TABLE `products` ADD COLUMN `commission_mode` ENUM('own_rate', 'same_as_product', 'flat') NOT NULL DEFAULT 'own_rate',
    ADD COLUMN `commission_ref_product_id` CHAR(36) NULL,
    ADD COLUMN `flat_amount_cents` BIGINT NULL;

-- CreateTable
CREATE TABLE `rate_card_entries` (
    `id` CHAR(36) NOT NULL,
    `kind` ENUM('agent', 'dealer_tier') NOT NULL,
    `agent_id` CHAR(36) NULL,
    `tier` INTEGER NULL,
    `card_key` VARCHAR(50) NOT NULL,
    `product_id` CHAR(36) NOT NULL,
    `source_id` CHAR(36) NULL,
    `source_key` VARCHAR(36) NOT NULL,
    `amount_cents` BIGINT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `effective_from` DATE NOT NULL,
    `reason` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NOT NULL,

    INDEX `rate_card_entries_agent_id_idx`(`agent_id`),
    INDEX `rate_card_entries_product_id_idx`(`product_id`),
    INDEX `rate_card_entries_source_id_idx`(`source_id`),
    UNIQUE INDEX `rate_card_entries_card_key_product_id_source_key_effective_f_key`(`card_key`, `product_id`, `source_key`, `effective_from`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `agent_multipliers` (
    `id` CHAR(36) NOT NULL,
    `agent_id` CHAR(36) NOT NULL,
    `month` DATE NOT NULL,
    `source_id` CHAR(36) NULL,
    `basis_points` INTEGER NOT NULL,
    `note` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `agent_multipliers_agent_id_month_idx`(`agent_id`, `month`),
    INDEX `agent_multipliers_source_id_idx`(`source_id`),
    INDEX `agent_multipliers_month_idx`(`month`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `commission_periods` (
    `id` CHAR(36) NOT NULL,
    `month` DATE NOT NULL,
    `status` ENUM('open', 'closed') NOT NULL DEFAULT 'open',
    `final_tier` INTEGER NULL,
    `needs_sync` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `commission_periods_month_key`(`month`),
    INDEX `commission_periods_needs_sync_idx`(`needs_sync`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `commission_lines` (
    `id` CHAR(36) NOT NULL,
    `layer` ENUM('dealer', 'agent') NOT NULL,
    `kind` ENUM('earn', 'void', 'clawback', 'adjustment') NOT NULL,
    `order_id` CHAR(36) NULL,
    `order_line_id` CHAR(36) NULL,
    `agent_id` CHAR(36) NOT NULL,
    `source_id` CHAR(36) NULL,
    `product_id` CHAR(36) NULL,
    `rate_product_id` CHAR(36) NULL,
    `quantity` INTEGER NULL,
    `month` DATE NOT NULL,
    `tier` INTEGER NULL,
    `rate_cents` BIGINT NULL,
    `basis_points` INTEGER NULL,
    `rate_missing` BOOLEAN NOT NULL DEFAULT false,
    `rate_entry_id` CHAR(36) NULL,
    `amount_cents` BIGINT NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `reverses_line_id` CHAR(36) NULL,
    `reason` TEXT NULL,
    `policy_version` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NOT NULL,

    UNIQUE INDEX `commission_lines_reverses_line_id_key`(`reverses_line_id`),
    INDEX `commission_lines_order_id_idx`(`order_id`),
    INDEX `commission_lines_order_line_id_idx`(`order_line_id`),
    INDEX `commission_lines_agent_id_month_idx`(`agent_id`, `month`),
    INDEX `commission_lines_month_layer_idx`(`month`, `layer`),
    INDEX `commission_lines_source_id_idx`(`source_id`),
    INDEX `commission_lines_product_id_idx`(`product_id`),
    INDEX `commission_lines_rate_product_id_idx`(`rate_product_id`),
    INDEX `commission_lines_policy_version_idx`(`policy_version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateIndex
CREATE INDEX `products_commission_ref_product_id_idx` ON `products`(`commission_ref_product_id`);

-- AddForeignKey
ALTER TABLE `products` ADD CONSTRAINT `products_commission_ref_product_id_fkey` FOREIGN KEY (`commission_ref_product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `rate_card_entries` ADD CONSTRAINT `rate_card_entries_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `rate_card_entries` ADD CONSTRAINT `rate_card_entries_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `rate_card_entries` ADD CONSTRAINT `rate_card_entries_source_id_fkey` FOREIGN KEY (`source_id`) REFERENCES `lead_sources`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agent_multipliers` ADD CONSTRAINT `agent_multipliers_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agent_multipliers` ADD CONSTRAINT `agent_multipliers_source_id_fkey` FOREIGN KEY (`source_id`) REFERENCES `lead_sources`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `commission_lines` ADD CONSTRAINT `commission_lines_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `commission_lines` ADD CONSTRAINT `commission_lines_order_line_id_fkey` FOREIGN KEY (`order_line_id`) REFERENCES `order_lines`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `commission_lines` ADD CONSTRAINT `commission_lines_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `commission_lines` ADD CONSTRAINT `commission_lines_source_id_fkey` FOREIGN KEY (`source_id`) REFERENCES `lead_sources`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `commission_lines` ADD CONSTRAINT `commission_lines_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `commission_lines` ADD CONSTRAINT `commission_lines_rate_product_id_fkey` FOREIGN KEY (`rate_product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `commission_lines` ADD CONSTRAINT `commission_lines_reverses_line_id_fkey` FOREIGN KEY (`reverses_line_id`) REFERENCES `commission_lines`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `commission_lines` ADD CONSTRAINT `commission_lines_policy_version_fkey` FOREIGN KEY (`policy_version`) REFERENCES `policy_versions`(`version`) ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Invariants the application also enforces.
ALTER TABLE `rate_card_entries`
  ADD CONSTRAINT `rate_card_entries_amount_not_negative` CHECK (`amount_cents` IS NULL OR `amount_cents` >= 0),
  ADD CONSTRAINT `rate_card_entries_card_matches` CHECK (
    (`kind` = 'agent' AND `agent_id` IS NOT NULL AND `tier` IS NULL AND `card_key` = CONCAT('agent:', `agent_id`))
    OR (`kind` = 'dealer_tier' AND `agent_id` IS NULL AND `tier` >= 1 AND `card_key` = CONCAT('tier:', `tier`))
  ),
  ADD CONSTRAINT `rate_card_entries_source_matches` CHECK (
    (`source_id` IS NULL AND `source_key` = 'any') OR `source_key` = `source_id`
  );
ALTER TABLE `agent_multipliers`
  ADD CONSTRAINT `agent_multipliers_month_is_month` CHECK (DAYOFMONTH(`month`) = 1),
  ADD CONSTRAINT `agent_multipliers_basis_points_range` CHECK (`basis_points` BETWEEN 1 AND 100000);
ALTER TABLE `commission_periods`
  ADD CONSTRAINT `commission_periods_month_is_month` CHECK (DAYOFMONTH(`month`) = 1),
  ADD CONSTRAINT `commission_periods_final_tier` CHECK (`final_tier` IS NULL OR `final_tier` >= 1);
ALTER TABLE `products`
  ADD CONSTRAINT `products_commission_reference` CHECK (
    (`commission_mode` = 'same_as_product') = (`commission_ref_product_id` IS NOT NULL)
    AND (`commission_ref_product_id` IS NULL OR `commission_ref_product_id` <> `id`)
  ),
  ADD CONSTRAINT `products_flat_amount_not_negative` CHECK (`flat_amount_cents` IS NULL OR `flat_amount_cents` >= 0);
ALTER TABLE `commission_lines`
  ADD CONSTRAINT `commission_lines_month_is_month` CHECK (DAYOFMONTH(`month`) = 1),
  ADD CONSTRAINT `commission_lines_amount_matches_kind` CHECK (
    (`kind` = 'earn' AND `amount_cents` >= 0)
    OR (`kind` IN ('void', 'clawback') AND `amount_cents` <= 0)
    OR `kind` = 'adjustment'
  ),
  ADD CONSTRAINT `commission_lines_reversal_has_target` CHECK (
    (`kind` IN ('void', 'clawback')) = (`reverses_line_id` IS NOT NULL)
  ),
  ADD CONSTRAINT `commission_lines_earn_is_complete` CHECK (
    `kind` <> 'earn'
    OR (`order_line_id` IS NOT NULL AND `product_id` IS NOT NULL AND `quantity` >= 1 AND `rate_cents` IS NOT NULL)
  ),
  ADD CONSTRAINT `commission_lines_layer_fields` CHECK (
    (`layer` = 'dealer' AND `basis_points` IS NULL) OR (`layer` = 'agent' AND `tier` IS NULL)
  );

-- Money history and rate history are never changed or removed.
CREATE TRIGGER `commission_lines_no_update` BEFORE UPDATE ON `commission_lines` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on commission_lines is not allowed'; END;
CREATE TRIGGER `commission_lines_no_delete` BEFORE DELETE ON `commission_lines` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on commission_lines is not allowed'; END;
CREATE TRIGGER `rate_card_entries_no_update` BEFORE UPDATE ON `rate_card_entries` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on rate_card_entries is not allowed'; END;
CREATE TRIGGER `rate_card_entries_no_delete` BEFORE DELETE ON `rate_card_entries` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on rate_card_entries is not allowed'; END;
CREATE TRIGGER `agent_multipliers_no_delete` BEFORE DELETE ON `agent_multipliers` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on agent_multipliers is not allowed'; END;
CREATE TRIGGER `commission_periods_no_delete` BEFORE DELETE ON `commission_periods` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on commission_periods is not allowed'; END;
