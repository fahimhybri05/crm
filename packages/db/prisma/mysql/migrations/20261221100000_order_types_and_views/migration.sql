-- AlterTable
ALTER TABLE `orders` ADD COLUMN `order_type` ENUM('residential', 'business', 'mobile', '5g') NULL;

-- CreateTable
CREATE TABLE `saved_views` (
    `id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `page` VARCHAR(50) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `query` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    INDEX `saved_views_user_id_page_idx`(`user_id`, `page`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `saved_views` ADD CONSTRAINT `saved_views_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Business data: soft delete only.
CREATE TRIGGER `saved_views_no_delete` BEFORE DELETE ON `saved_views` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on saved_views is not allowed'; END;

-- orders.order_type is inferred for existing orders by the worker in batches; until then it is null.
