-- CreateTable
CREATE TABLE `api_tokens` (
    `id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `token_hash` CHAR(64) NOT NULL,
    `hint` VARCHAR(20) NOT NULL,
    `scopes` JSON NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `last_used_at` DATETIME(3) NULL,
    `revoked_at` DATETIME(3) NULL,
    `revoked_by` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `api_tokens_token_hash_key`(`token_hash`),
    INDEX `api_tokens_user_id_created_at_idx`(`user_id`, `created_at`),
    INDEX `api_tokens_revoked_by_idx`(`revoked_by`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `api_tokens` ADD CONSTRAINT `api_tokens_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `api_tokens` ADD CONSTRAINT `api_tokens_revoked_by_fkey` FOREIGN KEY (`revoked_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Invariants: a revocation names who did it; a token ends after it starts.
ALTER TABLE `api_tokens` ADD CONSTRAINT `api_tokens_version_positive` CHECK (`version` > 0);
ALTER TABLE `api_tokens` ADD CONSTRAINT `api_tokens_revoked_together` CHECK ((`revoked_at` IS NULL) = (`revoked_by` IS NULL));
ALTER TABLE `api_tokens` ADD CONSTRAINT `api_tokens_expires_after_created` CHECK (`expires_at` > `created_at`);
CREATE TRIGGER `api_tokens_no_delete` BEFORE DELETE ON `api_tokens` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on api_tokens is not allowed'; END;

-- Tokens start with the Super Admin only.
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission`)
SELECT r.`id`, 'api_tokens.manage' FROM `roles` r WHERE r.`code` = 'super_admin';
