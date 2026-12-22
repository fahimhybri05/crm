-- AlterTable
ALTER TABLE `imports` ADD COLUMN `sale_month` DATE NULL;


-- The month a file belongs to is always stored as its first day.
ALTER TABLE `imports`
  ADD CONSTRAINT `imports_sale_month_first_day` CHECK (`sale_month` IS NULL OR DAYOFMONTH(`sale_month`) = 1);
