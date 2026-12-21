-- AlterTable
ALTER TABLE `agent_multipliers` ADD COLUMN `live_key` VARCHAR(90) NULL;

-- One live multiplier per agent, month and source. A duplicate saved before this release makes
-- the unique index below fail: remove one of the two first.
UPDATE `agent_multipliers`
SET `live_key` = CONCAT(`agent_id`, '|', DATE_FORMAT(`month`, '%Y-%m'), '|', COALESCE(`source_id`, 'any'))
WHERE `deleted_at` IS NULL;

-- AlterTable
ALTER TABLE `commission_lines` ADD COLUMN `earned_month` DATE NULL;

-- AlterTable
ALTER TABLE `commission_periods` ADD COLUMN `closed_at` DATETIME(3) NULL,
    ADD COLUMN `closed_by` CHAR(36) NULL;

-- CreateTable
CREATE TABLE `agent_payouts` (
    `id` CHAR(36) NOT NULL,
    `agent_id` CHAR(36) NOT NULL,
    `month` DATE NOT NULL,
    `owed_cents` BIGINT NOT NULL,
    `paid_cents` BIGINT NOT NULL,
    `currency` CHAR(3) NOT NULL DEFAULT 'CAD',
    `paid_on` DATE NOT NULL,
    `method` VARCHAR(191) NULL,
    `reference` VARCHAR(191) NULL,
    `note` TEXT NULL,
    `snapshot` JSON NOT NULL,
    `live_key` VARCHAR(50) NULL,
    `unmark_reason` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `agent_payouts_live_key_key`(`live_key`),
    INDEX `agent_payouts_agent_id_month_idx`(`agent_id`, `month`),
    INDEX `agent_payouts_month_idx`(`month`),
    INDEX `agent_payouts_paid_on_idx`(`paid_on`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateIndex
CREATE UNIQUE INDEX `agent_multipliers_live_key_key` ON `agent_multipliers`(`live_key`);

-- CreateIndex
CREATE INDEX `commission_lines_rate_entry_id_idx` ON `commission_lines`(`rate_entry_id`);

-- AddForeignKey
ALTER TABLE `commission_lines` ADD CONSTRAINT `commission_lines_rate_entry_id_fkey` FOREIGN KEY (`rate_entry_id`) REFERENCES `rate_card_entries`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `agent_payouts` ADD CONSTRAINT `agent_payouts_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Invariants the application also enforces.
ALTER TABLE `commission_lines`
  ADD CONSTRAINT `commission_lines_earned_month_is_month` CHECK (`earned_month` IS NULL OR DAYOFMONTH(`earned_month`) = 1);
ALTER TABLE `commission_periods`
  ADD CONSTRAINT `commission_periods_closed_fields` CHECK (
    (`status` = 'closed') = (`closed_at` IS NOT NULL AND `closed_by` IS NOT NULL AND `final_tier` IS NOT NULL)
  );
ALTER TABLE `agent_multipliers`
  ADD CONSTRAINT `agent_multipliers_live_key_when_live` CHECK ((`deleted_at` IS NULL) = (`live_key` IS NOT NULL));
ALTER TABLE `agent_payouts`
  ADD CONSTRAINT `agent_payouts_month_is_month` CHECK (DAYOFMONTH(`month`) = 1),
  ADD CONSTRAINT `agent_payouts_paid_not_negative` CHECK (`paid_cents` >= 0),
  ADD CONSTRAINT `agent_payouts_live_key_when_live` CHECK ((`deleted_at` IS NULL) = (`live_key` IS NOT NULL)),
  ADD CONSTRAINT `agent_payouts_unmark_has_reason` CHECK (`deleted_at` IS NULL OR `unmark_reason` IS NOT NULL);

-- Payouts are unmarked, never removed.
CREATE TRIGGER `agent_payouts_no_delete` BEFORE DELETE ON `agent_payouts` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on agent_payouts is not allowed'; END;
