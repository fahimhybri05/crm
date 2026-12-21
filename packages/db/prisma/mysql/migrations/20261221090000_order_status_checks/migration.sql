-- A stage's default status sits on that stage and stays active (ADR 0006).
ALTER TABLE `order_statuses` ADD CONSTRAINT `order_statuses_default_check`
  CHECK (`default_for` IS NULL OR (`default_for` = `stage` AND `active`));
