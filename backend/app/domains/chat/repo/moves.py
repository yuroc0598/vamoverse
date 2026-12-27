PLAYER_NAMES = 'SELECT id, display_name AS name, user_id AS "userId", birth_year AS "birthYear" FROM players WHERE id = ANY($1::text[])'

SESSION_OFFERINGS = "SELECT id, offering_id FROM sessions WHERE id = ANY($1::text[])"

DATE_WHEN = "SELECT s.starts_at AS starts, o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1"

PROVIDER_USER = "SELECT user_id FROM providers WHERE id = $1"

SESSION_CONTEXT = (
    'SELECT s.id, s.offering_id AS "offeringId", o.provider_id AS "providerId", o.kind, o.title, o.timezone, o.audience, s.starts_at AS "startsAt", o.chat_mode AS "chatMode",'
    " o.location_name AS place FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = ANY($1::text[])"
)

COURT_NAMES = "SELECT id, name FROM courts WHERE id = ANY($1::text[])"

DAY_EVENTS = "SELECT d.id, d.event_id AS event, e.title, e.timezone, COALESCE(dc.name, d.location_name, c.name, e.location_name) AS place FROM event_days d JOIN events e ON e.id = d.event_id LEFT JOIN courts c ON c.id = e.court_id LEFT JOIN courts dc ON dc.id = d.court_id WHERE d.id = ANY($1::text[])"

DAY_SESSION_COUNT = (
    "SELECT count(*)::int AS n FROM event_days WHERE event_id = $1 AND status = 'scheduled'"
    " AND (starts_at AT TIME ZONE $2)::date = ($3::timestamptz AT TIME ZONE $2)::date"
)

FAMILY_BOOKING = (
    "SELECT id, session_id AS \"sessionId\" FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2 AND status <> 'cancelled'"
    " ORDER BY created_at DESC LIMIT 1"
)
