from __future__ import annotations

EVENT_DAY = "SELECT starts_at AS \"startsAt\" FROM event_days WHERE id = $1 AND event_id = $2 AND status = 'scheduled'"
