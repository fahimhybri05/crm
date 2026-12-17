-- CreateTable
CREATE TABLE `agent_rates` (
    `id` CHAR(36) NOT NULL,
    `scope_key` VARCHAR(36) NOT NULL,
    `agent_id` CHAR(36) NULL,
    `product_id` CHAR(36) NOT NULL,
    `amount_cents` BIGINT NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `effective_from` DATE NOT NULL,
    `reason` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `agent_rates_agent_id_idx`(`agent_id`),
    INDEX `agent_rates_product_id_idx`(`product_id`),
    UNIQUE INDEX `agent_rates_scope_key_product_id_effective_from_key`(`scope_key`, `product_id`, `effective_from`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `agent_ledger` (
    `id` CHAR(36) NOT NULL,
    `agent_id` CHAR(36) NOT NULL,
    `kind` ENUM('earned', 'clawback', 'adjustment', 'payment') NOT NULL,
    `amount_cents` BIGINT NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `order_id` CHAR(36) NULL,
    `period` DATE NOT NULL,
    `occurred_on` DATE NOT NULL,
    `method` VARCHAR(191) NULL,
    `reference` VARCHAR(191) NULL,
    `reason` TEXT NULL,
    `detail` JSON NULL,
    `policy_version` INTEGER NOT NULL,
    `idempotency_key` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NOT NULL,

    UNIQUE INDEX `agent_ledger_idempotency_key_key`(`idempotency_key`),
    INDEX `agent_ledger_agent_id_period_idx`(`agent_id`, `period`),
    INDEX `agent_ledger_period_idx`(`period`),
    INDEX `agent_ledger_policy_version_idx`(`policy_version`),
    INDEX `agent_ledger_order_id_idx`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `agent_rates` ADD CONSTRAINT `agent_rates_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agent_rates` ADD CONSTRAINT `agent_rates_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agent_ledger` ADD CONSTRAINT `agent_ledger_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agent_ledger` ADD CONSTRAINT `agent_ledger_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agent_ledger` ADD CONSTRAINT `agent_ledger_policy_version_fkey` FOREIGN KEY (`policy_version`) REFERENCES `policy_versions`(`version`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Rules that the Prisma schema cannot express.

ALTER TABLE `agent_rates`
  ADD CONSTRAINT `agent_rates_amount_not_negative` CHECK (`amount_cents` >= 0),
  ADD CONSTRAINT `agent_rates_scope_matches_agent` CHECK (
    (`agent_id` IS NULL AND `scope_key` = 'default') OR (`scope_key` = `agent_id`)
  );

ALTER TABLE `agent_ledger`
  ADD CONSTRAINT `agent_ledger_period_is_month` CHECK (DAYOFMONTH(`period`) = 1),
  ADD CONSTRAINT `agent_ledger_amount_matches_kind` CHECK (
    (`kind` = 'earned' AND `amount_cents` >= 0 AND `order_id` IS NOT NULL)
    OR (`kind` = 'clawback' AND `amount_cents` <= 0 AND `order_id` IS NOT NULL)
    OR (`kind` = 'payment' AND `amount_cents` < 0)
    OR (`kind` = 'adjustment' AND `amount_cents` <> 0 AND trim(coalesce(`reason`, '')) <> '')
  ),
  -- An order earns once and is taken back once.
  ADD CONSTRAINT `agent_ledger_one_per_order` CHECK (
    `kind` NOT IN ('earned', 'clawback')
    OR `idempotency_key` = CONCAT('agent-pay:', `kind`, ':', `order_id`)
  );

-- History: rows can only be added.
CREATE TRIGGER `agent_ledger_no_update` BEFORE UPDATE ON `agent_ledger` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on agent_ledger is not allowed'; END;
CREATE TRIGGER `agent_ledger_no_delete` BEFORE DELETE ON `agent_ledger` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on agent_ledger is not allowed'; END;
-- Business data: soft delete only.
CREATE TRIGGER `agent_rates_no_delete` BEFORE DELETE ON `agent_rates` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on agent_rates is not allowed'; END;

-- Roles that already exist get the new permissions; new installs get them from the seed.
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT r.`id`, p.`permission`
FROM `roles` r
JOIN (
  SELECT 'super_admin' AS `role_code`, 'commission.rates' AS `permission`
  UNION ALL SELECT 'super_admin', 'commission.pay'
  UNION ALL SELECT 'admin', 'commission.pay'
  UNION ALL SELECT 'finance', 'commission.pay'
) p ON p.`role_code` = r.`code`;
