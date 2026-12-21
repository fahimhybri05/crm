-- AlterTable
ALTER TABLE `orders` ADD COLUMN `assigned_employee_id` CHAR(36) NULL;

-- AlterTable
ALTER TABLE `roles` ADD COLUMN `order_scope` ENUM('all', 'assigned', 'own') NOT NULL DEFAULT 'all',
    ADD COLUMN `shows_commission` BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE `users` ADD COLUMN `agent_id` CHAR(36) NULL;

-- CreateTable
CREATE TABLE `user_access` (
    `id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `order_scope` ENUM('all', 'assigned', 'own') NULL,
    `can_view_commission` BOOLEAN NULL,
    `can_change_status` BOOLEAN NULL,
    `can_export` BOOLEAN NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `user_access_user_id_key`(`user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateIndex
CREATE INDEX `orders_assigned_employee_id_idx` ON `orders`(`assigned_employee_id`);

-- CreateIndex
CREATE UNIQUE INDEX `users_agent_id_key` ON `users`(`agent_id`);

-- AddForeignKey
ALTER TABLE `users` ADD CONSTRAINT `users_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `user_access` ADD CONSTRAINT `user_access_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `orders` ADD CONSTRAINT `orders_assigned_employee_id_fkey` FOREIGN KEY (`assigned_employee_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Business data: soft delete only.
CREATE TRIGGER `user_access_no_delete` BEFORE DELETE ON `user_access` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on user_access is not allowed'; END;

-- Data Entry never saw commission; record that on the role.
UPDATE `roles` SET `shows_commission` = false WHERE `code` = 'data_entry';

-- Roles that already exist keep what they could do; new installs get it from the seed.
-- The Employee and Agent roles are added by pnpm db:seed.
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT r.`id`, p.`permission`
FROM `roles` r
JOIN (
  SELECT 'super_admin' AS `role_code`, 'orders.assign' AS `permission`
  UNION ALL SELECT 'super_admin', 'orders.reassign_agent'
  UNION ALL SELECT 'admin', 'orders.assign'
  UNION ALL SELECT 'admin', 'orders.reassign_agent'
) p ON p.`role_code` = r.`code`;

-- Every role that could read payouts, including roles added by hand, keeps reading statements
-- and provider amounts.
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT rp.`role_id`, p.`permission`
FROM `role_permissions` rp
CROSS JOIN (
  SELECT 'commission.view_own' AS `permission`
  UNION ALL SELECT 'commission.view_dealer'
) p
WHERE rp.`permission` = 'payouts.view';
