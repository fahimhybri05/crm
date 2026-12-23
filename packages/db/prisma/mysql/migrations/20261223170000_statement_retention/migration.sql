-- Statement retention (0.28.0, ADR 0013 and 0015): when a purge blanked a statement's rows.
ALTER TABLE `reconciliation_imports` ADD COLUMN `purged_at` DATETIME(3) NULL;
