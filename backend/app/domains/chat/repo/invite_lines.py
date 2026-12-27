INVITE_BOOKING = """SELECT b.id, b.session_id AS "sessionId", b.player_id AS "playerId", p.display_name AS "playerName",
         b.booked_by_user_id AS "bookedByUserId", b.provider_id AS "providerId"
       FROM bookings b JOIN players p ON p.id = b.player_id WHERE b.id = $1"""

INVITE_SESSIONS = """SELECT s.id, o.title, o.kind, s.starts_at AS "startsAt", o.timezone, s.provider_id AS "providerId",
         u.display_name AS "providerName", to_char(s.starts_at AT TIME ZONE o.timezone, 'YYYY-MM-DD') AS day
       FROM sessions s JOIN offerings o ON o.id = s.offering_id
         JOIN providers p ON p.id = s.provider_id JOIN users u ON u.id = p.user_id WHERE s.id = ANY($1)"""

BOOKING_SESSION_IDS = 'SELECT b.id, b.session_id AS "sessionId" FROM bookings b WHERE b.id = ANY($1)'

INVITE_PLAYER = 'SELECT user_id AS "user", guardian_user_id AS "guardian" FROM players WHERE id = $1'

INVITE_USER = "SELECT display_name AS name FROM users WHERE id = $1"

CAMP_INVITE = """SELECT r.id, r.player_id AS "playerId", r.player_name AS "playerName", r.booked_by_user_id AS "bookedByUserId",
         r.provider_id AS "providerId", e.title, e.timezone,
         (SELECT min(d.date)::text FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "startDate",
         (SELECT max(d.date)::text FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "endDate",
         u.display_name AS "providerName"
       FROM event_registrations r JOIN events e ON e.id = r.event_id
         JOIN providers p ON p.id = r.provider_id JOIN users u ON u.id = p.user_id WHERE r.id = $1"""
