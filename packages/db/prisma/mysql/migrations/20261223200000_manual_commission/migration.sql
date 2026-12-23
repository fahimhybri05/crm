-- Mobile commission as amounts typed per order line (spec §17 G10), approved by the owner on
-- 2026-12-23. Additive: older code never sets the new mode, and ignores the new columns.
ALTER TABLE `products` MODIFY `commission_mode` ENUM('own_rate', 'same_as_product', 'flat', 'manual') NOT NULL DEFAULT 'own_rate';

ALTER TABLE `order_lines` ADD COLUMN `detail` VARCHAR(200) NULL,
    ADD COLUMN `agent_amount_cents` BIGINT NULL,
    ADD COLUMN `dealer_amount_cents` BIGINT NULL;

ALTER TABLE `order_lines`
  ADD CONSTRAINT `order_lines_manual_amounts_range`
  CHECK (`agent_amount_cents` BETWEEN 0 AND 100000000 AND `dealer_amount_cents` BETWEEN 0 AND 100000000);

ALTER TABLE `commission_lines` ADD COLUMN `manual` BOOLEAN NOT NULL DEFAULT false;
