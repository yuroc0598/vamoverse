SCHEDULED_DAYS = "SELECT id, starts_at FROM event_days WHERE event_id = $1 AND status = 'scheduled' ORDER BY starts_at, id"
