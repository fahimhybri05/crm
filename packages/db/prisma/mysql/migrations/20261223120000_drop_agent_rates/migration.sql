-- Contract step of ADR 0008: rate cards (rate_card_entries) replaced agent_rates in 0.13.0 and
-- nothing reads it since. Refuse to drop a table that still holds rows, so no rate is lost.
DROP PROCEDURE IF EXISTS `refuse_agent_rates_rows`;
CREATE PROCEDURE `refuse_agent_rates_rows`() BEGIN IF EXISTS (SELECT 1 FROM `agent_rates`) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'agent_rates still holds rows; move them to rate cards before this migration'; END IF; END;
CALL `refuse_agent_rates_rows`();
DROP PROCEDURE `refuse_agent_rates_rows`;

-- Drops its indexes, foreign keys, CHECKs and the agent_rates_no_delete trigger with it.
DROP TABLE `agent_rates`;
