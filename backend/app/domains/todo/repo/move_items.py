OPEN_CHANGES_FOR = (
    "SELECT DISTINCT c.id FROM move_changes c "
    "JOIN move_dates d ON d.change_id = c.id AND d.session_id IS NOT NULL "
    "JOIN bookings b ON b.session_id = d.session_id AND b.booked_by_user_id = $1 AND b.status = ANY($3) "
    "LEFT JOIN move_answers a ON a.change_id = c.id AND a.player_id = b.player_id "
    "WHERE c.state = 'open' AND c.answer_by > $2::timestamptz AND (a.answer IS NULL OR a.answer = 'pending')"
    " UNION SELECT DISTINCT c.id FROM move_changes c "
    "JOIN move_dates d ON d.change_id = c.id AND d.day_id IS NOT NULL "
    "JOIN move_answers a ON a.change_id = c.id AND a.family_user_id = $1 AND a.answer = 'pending' "
    "JOIN event_days e ON e.id = d.day_id "
    "JOIN event_registrations r ON r.event_id = e.event_id AND r.booked_by_user_id = $1 AND r.player_id = a.player_id "
    "AND r.status IN ('held','confirmed','offered') "
    "JOIN event_options o ON o.id = r.option_id AND e.id = ANY(COALESCE(r.day_ids, o.day_ids)) "
    "WHERE c.state = 'open' AND c.answer_by > $2::timestamptz"
)

TOLD_MOVE_NOW_FOR_DAYS = (
    'SELECT DISTINCT c.id AS "changeId", a.player_id AS "playerId", p.display_name AS "playerName", (p.user_id = $1) AS self '
    "FROM move_changes c "
    "JOIN move_dates d ON d.change_id = c.id AND d.day_id IS NOT NULL AND d.state = 'moved' "
    "JOIN event_days e ON e.id = d.day_id AND e.status = 'scheduled' AND e.starts_at > $2::timestamptz "
    "JOIN move_answers a ON a.change_id = c.id AND a.family_user_id = $1 AND a.answer = 'told' "
    "JOIN players p ON p.id = a.player_id "
    "JOIN event_registrations r ON r.event_id = e.event_id AND r.booked_by_user_id = $1 AND r.player_id = a.player_id "
    "AND r.status IN ('held','confirmed','offered') "
    "JOIN event_options o ON o.id = r.option_id AND e.id = ANY(COALESCE(r.day_ids, o.day_ids)) "
    "WHERE c.state = 'applied' AND c.applied_by = 'move_now' "
    "AND NOT EXISTS (SELECT 1 FROM move_dates d2 JOIN move_changes c2 ON c2.id = d2.change_id "
    "WHERE d2.day_id = d.day_id AND c2.state = 'applied' AND (c2.applied_at, c2.id) > (c.applied_at, c.id))"
    " ORDER BY 3, 2"
)

APPLIED_MOVE_NOW_FOR_BOOKINGS = (
    'SELECT b.id AS "bookingId", c.id AS "changeId" FROM bookings b '
    "JOIN move_dates d ON d.session_id = b.session_id AND d.state = 'moved' "
    "JOIN move_changes c ON c.id = d.change_id AND c.state = 'applied' AND c.applied_by = 'move_now' "
    "WHERE b.id = ANY($1) AND b.moved_at <= c.applied_at ORDER BY c.applied_at DESC"
)

ANSWERED_MOVED = (
    "SELECT DISTINCT b.id FROM bookings b "
    "JOIN move_dates d ON d.session_id = b.session_id "
    "JOIN move_changes c ON c.id = d.change_id AND c.state = 'applied' AND c.applied_by = 'answers' "
    "JOIN move_answers a ON a.change_id = c.id AND a.player_id = b.player_id AND a.family_user_id = $1 AND a.answer IN ('yes','no') "
    "WHERE b.id = ANY($2) AND b.moved_at <= c.applied_at"
)

CHANGE_ANSWER_BY = 'SELECT id, answer_by AS "answerBy" FROM move_changes WHERE id = ANY($1)'
MOVE_OWN_PLAYERS = "SELECT id FROM players WHERE user_id = $1 AND id = ANY($2) AND removed_at IS NULL"
MOVE_COACH_NAMES = """SELECT c.id, u.display_name AS name FROM move_changes c JOIN providers p ON p.id = c.provider_id
     JOIN users u ON u.id = p.user_id WHERE c.id = ANY($1)"""

OPEN_ASKS_FOR = (
    "SELECT c.id FROM move_changes c "
    "WHERE c.provider_id = $1 AND c.asked_by = 'player' AND c.state = 'open' AND c.coach_answer IS NULL AND c.answer_by > $2::timestamptz "
    "ORDER BY c.answer_by"
)
