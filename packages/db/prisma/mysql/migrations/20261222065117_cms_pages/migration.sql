-- CreateTable
CREATE TABLE `cms_pages` (
    `id` CHAR(36) NOT NULL,
    `slug` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `nav_label` VARCHAR(191) NULL,
    `nav_order` INTEGER NOT NULL DEFAULT 0,
    `published` BOOLEAN NOT NULL DEFAULT false,
    `seo_title` VARCHAR(191) NULL,
    `meta_description` TEXT NULL,
    `og_image_url` TEXT NULL,
    `canonical_url` TEXT NULL,
    `blocks` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_by` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,

    UNIQUE INDEX `cms_pages_slug_key`(`slug`),
    INDEX `cms_pages_published_nav_order_idx`(`published`, `nav_order`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `cms_page_revisions` (
    `id` CHAR(36) NOT NULL,
    `page_id` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL,
    `content` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` CHAR(36) NOT NULL,

    UNIQUE INDEX `cms_page_revisions_page_id_version_key`(`page_id`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `cms_page_revisions` ADD CONSTRAINT `cms_page_revisions_page_id_fkey` FOREIGN KEY (`page_id`) REFERENCES `cms_pages`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Invariants the application also enforces.
ALTER TABLE `cms_pages`
  ADD CONSTRAINT `cms_pages_slug_format` CHECK (REGEXP_LIKE(`slug`, '^[a-z0-9]+(-[a-z0-9]+)*$', 'c')),
  ADD CONSTRAINT `cms_pages_version_positive` CHECK (`version` > 0);
ALTER TABLE `cms_page_revisions`
  ADD CONSTRAINT `cms_page_revisions_version_positive` CHECK (`version` > 0);

CREATE TRIGGER `cms_pages_no_delete` BEFORE DELETE ON `cms_pages` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on cms_pages is not allowed'; END;
CREATE TRIGGER `cms_page_revisions_no_update` BEFORE UPDATE ON `cms_page_revisions` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'UPDATE on cms_page_revisions is not allowed'; END;
CREATE TRIGGER `cms_page_revisions_no_delete` BEFORE DELETE ON `cms_page_revisions` FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'DELETE on cms_page_revisions is not allowed'; END;
