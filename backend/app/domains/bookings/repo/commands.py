from __future__ import annotations

PROVIDER_NAME_PARAM = "SELECT u.display_name AS name FROM users u JOIN providers p ON p.user_id = u.id WHERE p.id = $1"

SERIES_TOP_PRICE = (
    "SELECT COALESCE(max(b.price_cents), 0)::int AS top FROM bookings b JOIN sessions s ON s.id = b.session_id"
    " WHERE b.offering_id = $1 AND b.player_id IS NOT DISTINCT FROM $2 AND b.status = 'invited'"
    " AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz"
)

SERIES_INVITE_IDS = (
    "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id"
    " WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status = 'invited'"
    " AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz ORDER BY s.starts_at, b.id FOR UPDATE OF b"
)

ACCEPT_SERIES_CARD = "UPDATE payments SET accept_series = true WHERE booking_id = $1 AND status = 'pending' AND purpose = 'card_setup'"

ADVISORY_LOCK = "SELECT pg_advisory_xact_lock(hashtext($1))"

PAYER_NAME = "SELECT display_name AS name FROM users WHERE id = $1"

MOVED_REV = "SELECT moved_at AS rev FROM bookings WHERE id = $1"

OWN_SESSIONS = "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at >= $2 ORDER BY starts_at, id"

EXISTING_SEAT = (
    "SELECT id, status FROM bookings WHERE session_id = $1 AND player_id = $2 AND status NOT IN ('cancelled', 'expired', 'declined', 'withdrawn', 'superseded')"
)

DAY_SESSIONS = "SELECT id FROM sessions WHERE provider_id = $1 AND status = 'scheduled' AND starts_at >= $2 AND starts_at < $3 AND starts_at > $4::timestamptz"

SERIES_STARTS = 'SELECT starts_at AS "startsAt" FROM sessions WHERE id = ANY($1) ORDER BY starts_at'

PROVIDER_TZ = "SELECT timezone AS tz FROM providers WHERE id = $1"

CONFIRM_BY_GUARDIAN = "SELECT display_name AS name FROM users WHERE id = $1"
