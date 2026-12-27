COACH_NAME = 'SELECT u.display_name AS name, pr.user_id AS "userId" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1'

EXISTING_THREAD = "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'"

FAMILY_NAME = "SELECT display_name AS name FROM users WHERE id = $1"

INSERT_SYSTEM_MESSAGE = "INSERT INTO messages (id, conversation_id, body, kind, system_kind) VALUES ($1, $2, $3, 'system', $4)"

TOUCH_CONVO = "UPDATE conversations SET last_message_at = now() WHERE id = $1"

BOOKING_ROWS = (
    'SELECT b.id AS "bookingId", b.provider_id AS "providerId", b.booked_by_user_id AS "familyUserId",'
    ' b.player_id AS "playerId", p.display_name AS who, p.guardian_user_id AS guardian, o.id AS "offeringId", o.kind, o.title, s.starts_at AS "startsAt", o.timezone\n'
    "     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN players p ON p.id = b.player_id\n"
    "     WHERE b.id = ANY($1::text[]) AND o.kind IN ('private', 'hitting', 'group', 'semi_private') ORDER BY s.starts_at"
)
