-- Contract step of ADR 0008: rate cards (rate_card_entries) replaced agent_rates in 0.13.0 and
-- nothing reads it since. Refuse to drop a table that still holds rows, so no rate is lost.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "agent_rates") THEN
    RAISE EXCEPTION 'agent_rates still holds rows; move them to rate cards before this migration';
  END IF;
END $$;

-- Drops its indexes, foreign keys, CHECKs and the no_hard_delete trigger with it.
DROP TABLE "agent_rates";
