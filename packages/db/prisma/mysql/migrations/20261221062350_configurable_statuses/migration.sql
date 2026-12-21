-- AlterTable
ALTER TABLE `orders` ADD COLUMN `status_id` CHAR(36) NULL;

-- AlterTable
ALTER TABLE `service_events` ADD COLUMN `from_status_id` CHAR(36) NULL,
    ADD COLUMN `to_status_id` CHAR(36) NULL;

-- CreateTable
CREATE TABLE `order_statuses` (
    `id` CHAR(36) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `stage` ENUM('draft', 'booked', 'scheduled', 'installed', 'cancelled', 'disconnected') NOT NULL,
    `default_for` ENUM('draft', 'booked', 'scheduled', 'installed', 'cancelled', 'disconnected') NULL,
    `tone` ENUM('neutral', 'good', 'warning', 'critical') NOT NULL DEFAULT 'neutral',
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `order_statuses_code_key`(`code`),
    UNIQUE INDEX `order_statuses_default_for_key`(`default_for`),
    INDEX `order_statuses_stage_idx`(`stage`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `order_status_transitions` (
    `id` CHAR(36) NOT NULL,
    `from_status_id` CHAR(36) NOT NULL,
    `to_status_id` CHAR(36) NOT NULL,
    `needs_override` BOOLEAN NOT NULL DEFAULT false,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `order_status_transitions_to_status_id_idx`(`to_status_id`),
    UNIQUE INDEX `order_status_transitions_from_status_id_to_status_id_key`(`from_status_id`, `to_status_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateIndex
CREATE INDEX `orders_status_id_install_date_idx` ON `orders`(`status_id`, `install_date`);

-- CreateIndex
CREATE INDEX `service_events_from_status_id_idx` ON `service_events`(`from_status_id`);

-- CreateIndex
CREATE INDEX `service_events_to_status_id_idx` ON `service_events`(`to_status_id`);

-- AddForeignKey
ALTER TABLE `order_status_transitions` ADD CONSTRAINT `order_status_transitions_from_status_id_fkey` FOREIGN KEY (`from_status_id`) REFERENCES `order_statuses`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `order_status_transitions` ADD CONSTRAINT `order_status_transitions_to_status_id_fkey` FOREIGN KEY (`to_status_id`) REFERENCES `order_statuses`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_status_id_fkey` FOREIGN KEY (`status_id`) REFERENCES `order_statuses`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `service_events` ADD CONSTRAINT `service_events_from_status_id_fkey` FOREIGN KEY (`from_status_id`) REFERENCES `order_statuses`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `service_events` ADD CONSTRAINT `service_events_to_status_id_fkey` FOREIGN KEY (`to_status_id`) REFERENCES `order_statuses`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Business data: soft delete only.
CREATE TRIGGER `order_statuses_no_delete` BEFORE DELETE ON `order_statuses` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on order_statuses is not allowed'; END;
CREATE TRIGGER `order_status_transitions_no_delete` BEFORE DELETE ON `order_status_transitions` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on order_status_transitions is not allowed'; END;

-- Times are written in UTC: prisma migrate does not set the session time zone.
-- One status per stage, as the CRM worked before statuses became configurable. pnpm db:seed adds
-- the same rows on a new install; both match on code.
INSERT IGNORE INTO `order_statuses` (`id`, `code`, `name`, `stage`, `default_for`, `tone`, `sort_order`, `active`, `created_at`, `updated_at`, `created_by`) VALUES
  ('019b3fa0-0000-7000-8000-000000000001', 'draft', 'Draft', 'draft', 'draft', 'neutral', 10, true, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000002', 'booked', 'Booked', 'booked', 'booked', 'neutral', 20, true, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000003', 'scheduled', 'Scheduled', 'scheduled', 'scheduled', 'warning', 30, true, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000004', 'installed', 'Installed', 'installed', 'installed', 'good', 40, true, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000005', 'cancelled', 'Cancelled', 'cancelled', 'cancelled', 'critical', 50, true, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000006', 'disconnected', 'Disconnected', 'disconnected', 'disconnected', 'critical', 60, true, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001');

-- The steps of the stage line. Re-opening an installed order needs orders.override and a reason (spec §5.3).
INSERT IGNORE INTO `order_status_transitions` (`id`, `from_status_id`, `to_status_id`, `needs_override`, `sort_order`, `created_at`, `updated_at`, `created_by`) VALUES
  ('019b3fa0-0000-7000-8000-000000000101', '019b3fa0-0000-7000-8000-000000000001', '019b3fa0-0000-7000-8000-000000000002', false, 0, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000102', '019b3fa0-0000-7000-8000-000000000002', '019b3fa0-0000-7000-8000-000000000003', false, 10, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000103', '019b3fa0-0000-7000-8000-000000000002', '019b3fa0-0000-7000-8000-000000000005', false, 20, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000104', '019b3fa0-0000-7000-8000-000000000003', '019b3fa0-0000-7000-8000-000000000004', false, 30, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000105', '019b3fa0-0000-7000-8000-000000000003', '019b3fa0-0000-7000-8000-000000000005', false, 40, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000106', '019b3fa0-0000-7000-8000-000000000004', '019b3fa0-0000-7000-8000-000000000006', false, 50, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001'),
  ('019b3fa0-0000-7000-8000-000000000107', '019b3fa0-0000-7000-8000-000000000004', '019b3fa0-0000-7000-8000-000000000003', true, 60, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3), '00000000-0000-7000-8000-000000000001');

-- orders.status_id is filled by the worker in batches (job status-backfill); until then an order
-- without one shows the default status of its stage.
