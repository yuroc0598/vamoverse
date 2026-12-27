ALTER TABLE event_hosts ADD COLUMN ended_as text CHECK (ended_as IN ('declined', 'denied', 'withdrawn', 'taken_off', 'left'));
