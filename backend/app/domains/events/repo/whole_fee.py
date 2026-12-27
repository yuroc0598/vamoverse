COVERED_SCHEDULED = (
    'SELECT d.id, d.starts_at AS "startsAt" FROM event_days d'
    " WHERE d.event_id = $1 AND d.status = 'scheduled' AND d.id = ANY($2::text[]) ORDER BY d.starts_at, d.id"
)
