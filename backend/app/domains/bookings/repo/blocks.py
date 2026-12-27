from __future__ import annotations

PAIR_OPEN_BOOKINGS = """SELECT b.id, b.session_id AS "sessionId", b.status FROM bookings b
     JOIN sessions s ON s.id = b.session_id JOIN providers pr ON pr.id = s.provider_id
     WHERE b.status = ANY($3) AND (
       (pr.user_id = $1 AND (b.booked_by_user_id = $2 OR b.player_id IN (SELECT id FROM players WHERE user_id = $2 OR guardian_user_id = $2)))
       OR (pr.user_id = $2 AND (b.booked_by_user_id = $1 OR b.player_id IN (SELECT id FROM players WHERE user_id = $1 OR guardian_user_id = $1)))
     ) FOR UPDATE OF b"""

PAIR_OPEN_REGS = """SELECT r.id, r.event_id AS "eventId", r.status FROM event_registrations r
     JOIN events e ON e.id = r.event_id JOIN providers pr ON pr.id = e.creator_provider_id
     WHERE r.status = ANY($3) AND (
       (pr.user_id = $1 AND (r.booked_by_user_id = $2 OR r.player_id IN (SELECT id FROM players WHERE user_id = $2 OR guardian_user_id = $2)))
       OR (pr.user_id = $2 AND (r.booked_by_user_id = $1 OR r.player_id IN (SELECT id FROM players WHERE user_id = $1 OR guardian_user_id = $1)))
     ) FOR UPDATE OF r"""

PAIR_OPEN_LESSON_REQUESTS = """SELECT l.id FROM lesson_requests l JOIN providers pr ON pr.id = l.coach_provider_id
     WHERE l.status = ANY($3) AND (
       (pr.user_id = $1 AND (l.booked_by_user_id = $2 OR l.player_id IN (SELECT id FROM players WHERE user_id = $2 OR guardian_user_id = $2)))
       OR (pr.user_id = $2 AND (l.booked_by_user_id = $1 OR l.player_id IN (SELECT id FROM players WHERE user_id = $1 OR guardian_user_id = $1)))
     ) FOR UPDATE OF l"""

CHILD_OPEN_BOOKINGS = "SELECT id, status FROM bookings WHERE player_id = $1 AND status = ANY($2) FOR UPDATE"

CHILD_OPEN_LESSON_REQUESTS = "SELECT id FROM lesson_requests WHERE player_id = $1 AND status = ANY($2) FOR UPDATE"

END_BOOKING = "UPDATE bookings SET status = $2, hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1"

END_BOOKING_BLOCKED = (
    "UPDATE bookings SET status = $2, invite_end_reason = 'block', hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1"
)

END_REG = "UPDATE event_registrations SET status = $2, hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1"

END_REG_BLOCKED = (
    "UPDATE event_registrations SET status = $2, invite_end_reason = 'block', hold_expires_at = NULL, offer_expires_at = NULL, updated_at = now() WHERE id = $1"
)

END_LESSON_REQUEST = "UPDATE lesson_requests SET status = $2, updated_at = now() WHERE id = $1"

END_INVITE_REQUEST = "UPDATE lesson_requests SET status = $2, updated_at = now() WHERE invite_booking_id = $1 AND status = 'invited'"
