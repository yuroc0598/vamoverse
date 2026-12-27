from app.domains.chat.repo.threads import IN_GROUP, group_offering, upcoming_booking

CLIENT_STATUS = "SELECT status FROM clients WHERE provider_id = $1 AND player_id = $2"

PROVIDER_PROFILE = 'SELECT pr.user_id AS "userId", u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1'

ONBOARDED_USER = 'SELECT pr.id AS "providerId" FROM users u LEFT JOIN providers pr ON pr.user_id = u.id WHERE u.id = $1 AND u.onboarded_at IS NOT NULL'

FALLBACK_BOOKING = (
    'SELECT b.player_id AS "playerId" FROM bookings b JOIN sessions s ON s.id = b.session_id\n'
    "         WHERE s.offering_id = $1 AND s.provider_id = $2 AND b.player_id IS NOT NULL\n"
    "           AND b.status NOT IN ('cancelled', 'expired', 'declined', 'withdrawn', 'superseded')\n"
    "         ORDER BY s.starts_at, b.created_at, b.id LIMIT 1"
)

SESSION_CANDIDATE = (
    'SELECT s.offering_id AS "offeringId", s.provider_id AS "providerId", o.title, o.audience, s.starts_at AS "startsAt", o.timezone, o.kind, '
    'o.chat_mode AS "chatMode", o.repeat_weekdays IS NOT NULL AS repeating\n'
    "     FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1"
)


MEMBER_CHECK_SQL = (
    "SELECT 1 FROM bookings b LEFT JOIN players p ON p.id = b.player_id JOIN sessions s ON s.id = b.session_id\n"
    f"     WHERE b.session_id = $1 AND ({IN_GROUP} OR ({upcoming_booking('$3::timestamptz')}))"
    " AND (b.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2) LIMIT 1"
)


OFFERING_CANDIDATE_SQL = (
    'SELECT o.provider_id AS "providerId", pr.user_id AS "coachUserId", o.title, o.audience,'
    " COALESCE(cardinality(o.repeat_weekdays), 0) <> 0 AS repeating FROM offerings o JOIN providers pr ON pr.id = o.provider_id\n"
    f"     WHERE o.id = $1 AND {group_offering('o')} AND (COALESCE(cardinality(o.repeat_weekdays), 0) = 0 OR o.chat_mode = 'one') AND EXISTS (\n"
    "       SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id\n"
    f"       WHERE b.offering_id = o.id AND b.booked_by_user_id = $2 AND ({IN_GROUP} OR ({upcoming_booking('$3::timestamptz')})))"
)

OFFERING_OWN_ONE = (
    "SELECT o.title, o.audience FROM offerings o\n"
    "     WHERE o.id = $1 AND o.provider_id = $2 AND COALESCE(cardinality(o.repeat_weekdays), 0) <> 0 AND o.chat_mode = 'one'"
)
