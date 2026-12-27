from __future__ import annotations

PARTIES_PLAYER = 'SELECT user_id AS "user", guardian_user_id AS "guardian" FROM players WHERE id = $1'

PARTIES_USER = "SELECT display_name AS name FROM users WHERE id = $1"

PARTIES_COACH = "SELECT user_id FROM providers WHERE id = $1"

BOOKING_PARTY = "SELECT player_id, player_name FROM bookings WHERE id = $1"

CONFIRM_ROWS = (
    'SELECT b.id, b.provider_id AS "providerId", b.player_id AS "playerId", b.player_name AS "playerName",'
    ' b.booked_by_user_id AS "bookedByUserId", s.provider_id AS "sProvider", u.display_name AS "sProviderName",'
    ' o.kind AS "sKind", o.title AS "sTitle", s.starts_at AS "sStartsAt", o.timezone AS "sTimezone"'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id"
    " JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id"
    " WHERE b.id = ANY($1)"
)

CANCEL_DETAIL = (
    "SELECT b.cancel_reason_key AS key, b.cancel_note AS note, s.cancel_reason_key AS skey, s.cancel_note AS snote"
    " FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1"
)
BILL_KIDS = 'SELECT id, birth_year AS "birthYear" FROM players WHERE id = ANY($1)'

SIBLING_SESSION_COUNT_SQL = (
    "SELECT count(*)::int AS n FROM sessions sib JOIN sessions me ON me.id = $1 JOIN offerings o ON o.id = me.offering_id"
    " WHERE sib.offering_id = me.offering_id AND (sib.starts_at AT TIME ZONE o.timezone)::date = (me.starts_at AT TIME ZONE o.timezone)::date"
    " AND sib.status IN ('scheduled', 'cancelled', 'completed')"
)
