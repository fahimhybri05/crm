-- CreateIndex
CREATE INDEX "commission_lines_earned_month_idx" ON "commission_lines"("earned_month");


-- A commission line never lands in a closed month (ADR 0008). FOR SHARE waits for a close of the
-- same month that is in progress and then reads its outcome, so a line and the close that would
-- leave it out never both commit.
CREATE FUNCTION commission_line_month_open() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  period_status "commission_period_status";
BEGIN
  SELECT "status" INTO period_status FROM "commission_periods"
  WHERE "month" = NEW."month" AND "deleted_at" IS NULL
  FOR SHARE;
  IF period_status = 'closed' THEN
    RAISE EXCEPTION 'commission month % is closed', NEW."month" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER commission_lines_month_open BEFORE INSERT ON "commission_lines" FOR EACH ROW EXECUTE FUNCTION commission_line_month_open();
