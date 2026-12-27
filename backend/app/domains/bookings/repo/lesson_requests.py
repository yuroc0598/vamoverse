from __future__ import annotations

ROW_COLUMNS = (
    'id, coach_provider_id AS "coachProviderId", player_id AS "playerId", booked_by_user_id AS "bookedByUserId", '
    'status, kind, invite_booking_id AS "inviteBookingId", created_at AS "createdAt", updated_at AS "updatedAt"'
)

GET = f"SELECT {ROW_COLUMNS} FROM lesson_requests WHERE id = $1"

GET_FOR_UPDATE = f"SELECT {ROW_COLUMNS} FROM lesson_requests WHERE id = $1 FOR UPDATE"

OPEN_FOR = """SELECT r.id, r.coach_provider_id AS "coachProviderId", r.player_id AS "playerId", r.booked_by_user_id AS "bookedByUserId",
         r.status, r.kind, r.invite_booking_id AS "inviteBookingId", r.created_at AS "createdAt", r.updated_at AS "updatedAt"
         FROM lesson_requests r LEFT JOIN bookings b ON b.id = r.invite_booking_id
         WHERE r.coach_provider_id = $1 AND r.player_id = $2
         AND (r.status IN ('requested','waitlisted')
           OR (r.status = 'invited' AND b.status IN ('invited','held') AND (b.offer_expires_at IS NULL OR b.offer_expires_at >= $3)))
         ORDER BY r.created_at DESC LIMIT 1"""

STALE_INVITED_FOR = """SELECT r.id FROM lesson_requests r JOIN bookings b ON b.id = r.invite_booking_id
         WHERE r.coach_provider_id = $1 AND r.player_id = $2 AND r.status = 'invited'
         AND b.status IN ('invited','held') AND b.offer_expires_at IS NOT NULL AND b.offer_expires_at < $3
         ORDER BY r.created_at DESC LIMIT 1"""

WAITING_FOR_COACH = f"""SELECT {ROW_COLUMNS} FROM lesson_requests WHERE coach_provider_id = $1 AND status = 'waitlisted'
         ORDER BY created_at, id"""

WAITING_COUNT = "SELECT count(*)::int AS n FROM lesson_requests WHERE coach_provider_id = $1 AND status = 'waitlisted'"

WAIT_POS = """SELECT 1 + count(*)::int AS pos FROM lesson_requests r WHERE r.coach_provider_id = $1 AND r.status = 'waitlisted' AND r.id <> $2
         AND (r.created_at, r.id) < (SELECT created_at, id FROM lesson_requests WHERE id = $2)"""

INSERT = """INSERT INTO lesson_requests (id, coach_provider_id, player_id, booked_by_user_id, status, kind)
     VALUES ($1, $2, $3, $4, 'requested', $5)"""

SET_STATUS = "UPDATE lesson_requests SET status = $2, updated_at = now() WHERE id = $1"

SET_INVITED = "UPDATE lesson_requests SET status = 'invited', invite_booking_id = $2, updated_at = now() WHERE id = $1"

INVITE_SIDES = """SELECT b.player_id AS "playerId", s.provider_id AS "providerId" FROM bookings b
     JOIN sessions s ON s.id = b.session_id WHERE b.id = $1"""

ANSWERED_BOOKING = """SELECT b.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE s.provider_id = $1 AND b.player_id = $2 AND b.created_at > $3
         AND b.status NOT IN ('cancelled','expired','declined','withdrawn','superseded')
         ORDER BY b.created_at LIMIT 1"""

OPEN_INVITE_FOR = """SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE s.provider_id = $1 AND b.player_id = $2 AND b.created_at > $3 AND b.status = 'invited' AND s.status = 'scheduled' AND s.starts_at > now()
         ORDER BY b.created_at DESC LIMIT 1"""

PROVIDER_USER_ID = 'SELECT user_id AS "userId" FROM providers WHERE id = $1'

PROVIDER_SLUG = "SELECT slug FROM providers WHERE id = $1"

ASKER_NAME = "SELECT u.display_name AS name FROM lesson_requests r JOIN users u ON u.id = r.booked_by_user_id WHERE r.id = $1"
