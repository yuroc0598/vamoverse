from app.domains.accounts.repo.players import coach_photo_part_sql
from app.domains.bookings.repo.invites import ghost_exclude_sql
from app.domains.bookings.repo.status import SEAT_SQL
from app.domains.events.repo.coverage import reg_days_sql
from app.domains.schedule.repo.places import SESSION_PLACE

SETTLED = """SELECT b.session_id AS "sessionId", bool_or(b.payment_status = 'credit') AS credit,
       bool_or(b.payment_status IN ('paid', 'paid_external')) AS paid
     FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.provider_id = $1 AND s.starts_at >= $2 AND s.starts_at < $3 AND b.status IN ('confirmed', 'attended', 'no_show')
     GROUP BY b.session_id"""

REPORTED = """SELECT DISTINCT b.session_id AS "sessionId" FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.provider_id = $1 AND s.starts_at >= $2 AND s.starts_at < $3 AND b.status IN ('confirmed', 'attended', 'no_show')
       AND b.payment_status IN ('due', 'failed', 'charging') AND b.sent_at IS NOT NULL AND b.not_received_at IS NULL"""

SESSIONS = f"""SELECT s.id, o.id AS "offeringId", o.kind, o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status, s.capacity,
       s.court_status AS "courtStatus", {SESSION_PLACE} AS place, o.repeat_weekdays IS NOT NULL AS weekly, o.slots_per_day > 1 AS slots,
       CASE WHEN s.status = 'cancelled' THEN (SELECT string_agg(DISTINCT b.player_name, ', ') FROM bookings b WHERE b.session_id = s.id AND b.status = 'cancelled')
         ELSE (SELECT string_agg(b.player_name || CASE WHEN b.status = 'invited' THEN ' · ' || $4 WHEN b.status = 'offered' THEN ' · ' || $5 ELSE '' END, ', ' ORDER BY b.created_at, b.id) FROM bookings b WHERE b.session_id = s.id AND (b.status IN {SEAT_SQL} OR b.status = 'invited')) END AS names,
       CASE WHEN o.visibility = 'invite' AND s.status = 'scheduled' THEN (SELECT string_agg(DISTINCT split_part(b.player_name, ' ', 1), ', ') FROM bookings b WHERE b.session_id = s.id AND b.status IN ('cancelled','late_cancelled','declined')) END AS "cancelledNames",
       CASE WHEN s.status = 'scheduled' THEN (SELECT string_agg(DISTINCT split_part(b.player_name, ' ', 1), ', ') FROM bookings b WHERE b.session_id = s.id AND b.status = 'late_cancelled') END AS "lateNames",
       CASE WHEN s.status = 'scheduled' THEN (SELECT string_agg(DISTINCT split_part(b.player_name, ' ', 1), ', ') FROM bookings b WHERE b.session_id = s.id AND b.status IN ('cancelled','late_cancelled') AND NOT b.invite_withdrawn) END AS "droppedNames",
       (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status IN {SEAT_SQL})::int AS seats,
       (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'invited')::int AS "invitedSeats",
       (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status IN ('confirmed','attended','no_show'))::int AS confirmed,
       (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'requested')::int AS requested,
       (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'offered')::int AS offered,
       s.cancel_reason_key AS "cancelReasonKey", s.cancel_note AS "cancelNote",
       (SELECT b.cancel_reason_key FROM bookings b WHERE b.session_id = s.id AND b.status IN ('cancelled','late_cancelled') ORDER BY b.updated_at DESC, b.id DESC LIMIT 1) AS "bookingCancelReasonKey",
       (SELECT b.cancel_note FROM bookings b WHERE b.session_id = s.id AND b.status IN ('cancelled','late_cancelled') ORDER BY b.updated_at DESC, b.id DESC LIMIT 1) AS "bookingCancelNote"
     FROM sessions s JOIN offerings o ON o.id = s.offering_id LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id
     WHERE s.provider_id = $1 AND ((s.starts_at >= $2 AND s.starts_at < $3) OR EXISTS (SELECT 1 FROM move_dates md JOIN move_changes c ON c.id = md.change_id
       WHERE md.session_id = s.id AND md.state = 'open' AND c.state = 'open' AND 'time' = ANY(md.changes) AND md.new_starts_at >= $2 AND md.new_starts_at < $3))
       AND (s.status <> 'cancelled' OR (NOT s.series_cancel AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status = 'cancelled')
         AND NOT EXISTS (SELECT 1 FROM sessions l WHERE l.offering_id = s.offering_id AND l.status = 'scheduled' AND {ghost_exclude_sql("l")} AND (l.starts_at AT TIME ZONE o.timezone)::date = (s.starts_at AT TIME ZONE o.timezone)::date)))
       AND {ghost_exclude_sql("s")}
     ORDER BY s.starts_at, s.created_at, s.id"""

SOLO = """SELECT b.session_id AS "sessionId", min(b.player_id) AS "playerId"
     FROM bookings b WHERE b.session_id = ANY($1) AND b.status IN ('confirmed', 'attended', 'no_show') AND b.player_id IS NOT NULL
     GROUP BY b.session_id HAVING count(*) = 1"""


def solo_photos_sql() -> str:
    return f'SELECT p.id, {coach_photo_part_sql("$1", "p")} AS "photoUrl" FROM players p WHERE p.id = ANY($2)'


EVENT_DAYS = f"""SELECT d.id, e.id AS "eventId", e.kind, e.title, d.starts_at AS "startsAt", d.ends_at AS "endsAt",
       (d.status = 'cancelled' OR e.status = 'cancelled') AS cancelled, COALESCE(dc.name, d.location_name, c.name, e.location_name) AS place, e.capacity,
       (SELECT count(*) FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE r.event_id = e.id AND d.id = ANY({reg_days_sql("r", "o")}) AND r.status = 'confirmed')::int AS "signedUp",
       (SELECT count(DISTINCT (d2.starts_at AT TIME ZONE e.timezone)::date) FROM event_days d2
         WHERE d2.event_id = e.id AND (d2.starts_at AT TIME ZONE e.timezone)::date <= (d.starts_at AT TIME ZONE e.timezone)::date)::int AS "dayNumber",
       (SELECT count(DISTINCT (d2.starts_at AT TIME ZONE e.timezone)::date) FROM event_days d2 WHERE d2.event_id = e.id)::int AS "dayCount"
     FROM event_days d JOIN events e ON e.id = d.event_id
     JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted'
     LEFT JOIN courts c ON c.id = e.court_id LEFT JOIN courts dc ON dc.id = d.court_id
     WHERE e.status IN ('published','completed','cancelled') AND ((d.starts_at >= $2 AND d.starts_at < $3) OR EXISTS (SELECT 1 FROM move_dates md JOIN move_changes c ON c.id = md.change_id
       WHERE md.day_id = d.id AND md.state = 'open' AND c.state = 'open' AND 'time' = ANY(md.changes) AND md.new_starts_at >= $2 AND md.new_starts_at < $3))
     ORDER BY d.starts_at, d.id"""


OWN = f"""SELECT b.id, 'booking' AS kind, o.title, u.display_name AS coach, b.player_name AS player, s.starts_at AS "startsAt", s.ends_at AS "endsAt",
       (s.status = 'cancelled') AS cancelled, {SESSION_PLACE} AS place,
       COALESCE(p.user_id = $1 OR (b.player_id IS NULL AND b.booked_by_user_id = $1), false) AS self, COALESCE(p.guardian_user_id = $1, false) AS guardian, b.payment_status AS "payStatus"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id
     JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = b.player_id LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id
     WHERE (b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND pr.user_id <> $1
       AND b.status IN ('confirmed','attended','no_show') AND ((s.starts_at >= $2 AND s.starts_at < $3) OR EXISTS (SELECT 1 FROM move_dates md JOIN move_changes c ON c.id = md.change_id
       WHERE md.session_id = s.id AND md.state = 'open' AND c.state = 'open' AND 'time' = ANY(md.changes) AND md.new_starts_at >= $2 AND md.new_starts_at < $3))
     UNION ALL
     SELECT r.id || ':' || d.id, 'signup', e.title, (SELECT hu.display_name FROM event_hosts h JOIN users hu ON hu.id = h.user_id WHERE h.event_id = e.id AND h.role = 'creator' LIMIT 1),
       r.player_name, d.starts_at, d.ends_at, (d.status = 'cancelled' OR e.status = 'cancelled'), COALESCE(dc.name, d.location_name, c.name, e.location_name),
       COALESCE(p.user_id = $1 OR (r.player_id IS NULL AND r.booked_by_user_id = $1), false), COALESCE(p.guardian_user_id = $1, false), r.payment_status
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id JOIN event_days d ON d.id = ANY({reg_days_sql("r", "o")}) JOIN events e ON e.id = r.event_id
     LEFT JOIN players p ON p.id = r.player_id LEFT JOIN courts c ON c.id = e.court_id LEFT JOIN courts dc ON dc.id = d.court_id
     WHERE (r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND r.status = 'confirmed'
       AND NOT EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted')
       AND d.starts_at >= $2 AND d.starts_at < $3"""
