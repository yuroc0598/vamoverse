ALTER TABLE sessions DROP CONSTRAINT sessions_offering_id_starts_at_key;
CREATE UNIQUE INDEX sessions_offering_start_live ON sessions (offering_id, starts_at) WHERE status <> 'cancelled';
