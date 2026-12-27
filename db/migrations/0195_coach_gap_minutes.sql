ALTER TABLE providers DROP CONSTRAINT providers_gap_minutes_check;
ALTER TABLE providers ADD CONSTRAINT providers_gap_minutes_check
  CHECK (gap_minutes >= 0 AND gap_minutes <= 175 AND gap_minutes % 5 = 0);
