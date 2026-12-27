KEPT_FOR_REG = 'SELECT day_id AS "dayId", kept_cents AS kept FROM event_day_kept_fees WHERE registration_id = $1'

RECORD_KEPT = (
    "INSERT INTO event_day_kept_fees (registration_id, day_id, kept_cents) VALUES ($1, $2, $3)"
    " ON CONFLICT (registration_id, day_id) DO UPDATE SET kept_cents = EXCLUDED.kept_cents"
)
