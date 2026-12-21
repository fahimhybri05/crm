-- CreateIndex
CREATE INDEX `commission_lines_earned_month_idx` ON `commission_lines`(`earned_month`);


-- A commission line never lands in a closed month (ADR 0008). The locking read waits for a close of
-- the same month that is in progress and then reads its outcome.
CREATE TRIGGER `commission_lines_month_open` BEFORE INSERT ON `commission_lines` FOR EACH ROW BEGIN DECLARE closed_count INT DEFAULT 0; SELECT COUNT(*) INTO closed_count FROM `commission_periods` WHERE `month` = NEW.`month` AND `deleted_at` IS NULL AND `status` = 'closed' FOR SHARE; IF closed_count > 0 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'commission month is closed'; END IF; END;
