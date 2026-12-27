from app.domains.bookings.repo.invites import ghost_exclude_sql
from app.domains.events.repo.coverage import opened_spot_sql, reg_days_sql
from app.domains.payments.repo.direct import shown_method_sql
from app.domains.schedule.repo.places import SESSION_PLACE

KIDS = "SELECT id, display_name AS name, avatar_url AS photo FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL ORDER BY COALESCE(date_part('year', birth_date)::int, birth_year), display_name, id"

SELF_PHOTO = "SELECT avatar_url AS photo FROM users WHERE id = $1"

PROVIDER_TZ = "SELECT timezone AS tz FROM providers WHERE id = $1"

BOOKINGS = (
    """SELECT b.id, b.status, b.payment_status AS "paymentStatus", {shown_b} AS "payMethod", b.card_timing AS "cardTiming", b.price_cents AS price, b.player_id AS "playerId", b.player_name AS "playerName",
       (p.user_id = $1 OR (b.player_id IS NULL AND b.booked_by_user_id = $1)) AS self, b.hold_expires_at AS "holdUntil", b.offer_expires_at AS "offerUntil",
       o.kind, o.title, o.timezone, s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status = 'cancelled' AS cancelled, b.cancel_reason_key AS "cancelReasonKey", s.cancel_reason_key AS "sessionCancelReasonKey", """
    + SESSION_PLACE
    + """ AS place, u.display_name AS coach, u.avatar_url AS "coachPhoto", s.capacity AS "capacity",
       b.move_declined_at IS NOT NULL AS "moveDeclined", b.removed_by_provider AS "removedByProvider",
       CASE WHEN p.user_id = $1 OR p.guardian_user_id = $1 OR (p.id IS NULL AND b.booked_by_user_id = $1)
         THEN COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = COALESCE(p.user_id, b.booked_by_user_id))) END AS "minePhoto", s.id AS "sessionId", o.id AS "offeringId"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     LEFT JOIN players p ON p.id = b.player_id LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id
     WHERE (b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND pr.user_id <> $1
       AND b.status IN ('confirmed','attended','no_show','invited','requested','waitlisted','offered','held','cancelled','late_cancelled') AND ((s.starts_at >= $2 AND s.starts_at < $3) OR EXISTS (SELECT 1 FROM move_dates md JOIN move_changes c ON c.id = md.change_id
         WHERE md.session_id = s.id AND md.state = 'open' AND c.state = 'open' AND 'time' = ANY(md.changes) AND md.new_starts_at >= $2 AND md.new_starts_at < $3))
       AND (b.status NOT IN ('cancelled','late_cancelled') OR (NOT b.invite_withdrawn AND NOT EXISTS
         (SELECT 1 FROM bookings b2 WHERE b2.session_id = b.session_id
           AND (b2.player_id = b.player_id OR (b2.player_id IS NULL AND b.player_id IS NULL AND b2.booked_by_user_id = b.booked_by_user_id))
           AND b2.status IN ('confirmed','held','offered','waitlisted','requested','invited'))
         AND b.id =
         (SELECT b3.id FROM bookings b3 WHERE b3.session_id = b.session_id
           AND (b3.player_id = b.player_id OR (b3.player_id IS NULL AND b.player_id IS NULL AND b3.booked_by_user_id = b.booked_by_user_id))
           AND b3.status IN ('cancelled','late_cancelled') AND NOT b3.invite_withdrawn ORDER BY b3.created_at DESC, b3.id DESC LIMIT 1)))
     ORDER BY s.starts_at, b.created_at, b.id"""
)

SIGNUPS = """SELECT r.id, d.id AS "dayId", e.id AS "eventId", e.kind, e.title, e.timezone, d.starts_at AS "startsAt", d.ends_at AS "endsAt", COALESCE(dc.name, d.location_name, c.name, e.location_name) AS place,
       CASE WHEN r.status = 'invited' THEN 'offered' ELSE r.status END AS status, r.payment_status AS "paymentStatus", {shown_r} AS "payMethod", r.price_cents AS price, r.player_id AS "playerId", r.player_name AS "playerName",
       (p.user_id = $1 OR (r.player_id IS NULL AND r.booked_by_user_id = $1)) AS self, r.hold_expires_at AS "holdUntil", r.offer_expires_at AS "offerUntil",
       d.status AS "dayStatus", d.cancel_reason AS "dayCancelReason",
       (SELECT count(DISTINCT (d2.starts_at AT TIME ZONE e.timezone)::date) FROM event_days d2
         WHERE d2.event_id = e.id AND (d2.starts_at AT TIME ZONE e.timezone)::date <= (d.starts_at AT TIME ZONE e.timezone)::date)::int AS "dayNumber",
       (SELECT count(DISTINCT (d2.starts_at AT TIME ZONE e.timezone)::date) FROM event_days d2 WHERE d2.event_id = e.id)::int AS "dayCount",
       (SELECT hu.display_name FROM event_hosts h JOIN users hu ON hu.id = h.user_id WHERE h.event_id = e.id AND h.role = 'creator' LIMIT 1) AS coach,
       (SELECT hu.avatar_url FROM event_hosts h JOIN users hu ON hu.id = h.user_id WHERE h.event_id = e.id AND h.role = 'creator' LIMIT 1) AS "coachPhoto",
       CASE WHEN p.user_id = $1 OR p.guardian_user_id = $1 OR (p.id IS NULL AND r.booked_by_user_id = $1)
         THEN COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = COALESCE(p.user_id, r.booked_by_user_id))) END AS "minePhoto"
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id JOIN event_days d ON d.id = ANY({reg_days}) JOIN events e ON e.id = r.event_id
     LEFT JOIN players p ON p.id = r.player_id LEFT JOIN courts c ON c.id = e.court_id LEFT JOIN courts dc ON dc.id = d.court_id
     WHERE (r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND (r.status IN ('held','confirmed','waitlisted','offered','cancelled','late_cancelled') OR {opened})
       AND NOT EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted')
       AND d.status IN ('scheduled','cancelled') AND e.status IN ('published','completed','cancelled') AND ((d.starts_at >= $2 AND d.starts_at < $3) OR EXISTS (SELECT 1 FROM move_dates md JOIN move_changes c ON c.id = md.change_id
         WHERE md.day_id = d.id AND md.state = 'open' AND c.state = 'open' AND 'time' = ANY(md.changes) AND md.new_starts_at >= $2 AND md.new_starts_at < $3))
       AND (r.status <> 'cancelled' OR (NOT EXISTS
         (SELECT 1 FROM event_registrations r2 JOIN event_options o2 ON o2.id = r2.option_id WHERE d.id = ANY({reg_days2})
           AND (r2.player_id = r.player_id OR (r2.player_id IS NULL AND r.player_id IS NULL AND r2.booked_by_user_id = r.booked_by_user_id))
           AND (r2.status IN ('held','confirmed','waitlisted','offered') OR {opened2}))
         AND r.id =
         (SELECT r3.id FROM event_registrations r3 JOIN event_options o3 ON o3.id = r3.option_id WHERE d.id = ANY({reg_days3})
           AND (r3.player_id = r.player_id OR (r3.player_id IS NULL AND r.player_id IS NULL AND r3.booked_by_user_id = r.booked_by_user_id))
           AND r3.status IN ('cancelled','late_cancelled') ORDER BY r3.created_at DESC, r3.id DESC LIMIT 1)))
     ORDER BY d.starts_at, r.created_at, r.id"""

MATES = """SELECT b.session_id AS "sessionId",
       COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = p.user_id)) AS photo
     FROM bookings b LEFT JOIN players p ON p.id = b.player_id
     WHERE b.session_id = ANY($2::text[]) AND b.status NOT IN ('cancelled','expired','declined')
       AND (p.user_id = $1 OR p.guardian_user_id = $1) AND COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = p.user_id)) IS NOT NULL
     ORDER BY b.created_at"""

FALLBACK_ZONE = """SELECT (SELECT timezone FROM users WHERE id = $1) AS saved,
       (SELECT timezone FROM providers WHERE id = $2) AS coach,
       (SELECT tz FROM (
          SELECT o.timezone AS tz, s.starts_at AS at FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id LEFT JOIN players p ON p.id = b.player_id
          WHERE b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1
          UNION ALL
          SELECT e.timezone, d.starts_at FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_days d ON d.event_id = e.id LEFT JOIN players p ON p.id = r.player_id
          WHERE r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1
        ) x ORDER BY abs(extract(epoch FROM at - COALESCE($3::timestamptz, now()))) LIMIT 1) AS nearest"""

EMPTY_STATE = """SELECT 1 FROM bookings b LEFT JOIN players p ON p.id = b.player_id WHERE b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1
     UNION ALL SELECT 1 FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id WHERE r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1
     UNION ALL SELECT 1 FROM offerings o WHERE o.provider_id = $2
     UNION ALL SELECT 1 FROM event_hosts h WHERE h.user_id = $1 AND h.status = 'accepted' LIMIT 1"""


def next_date_sql() -> str:
    return f"""SELECT min(at) AS at FROM (
       SELECT min(s.starts_at) AS at FROM sessions s WHERE s.provider_id = $2 AND s.status = 'scheduled' AND s.starts_at >= $3 AND {ghost_exclude_sql("s")}
       UNION ALL SELECT min(d.starts_at) FROM event_days d JOIN event_hosts h ON h.event_id = d.event_id AND h.user_id = $1 AND h.status = 'accepted' WHERE d.status = 'scheduled' AND d.starts_at >= $3
       UNION ALL SELECT min(s.starts_at) FROM bookings b JOIN sessions s ON s.id = b.session_id LEFT JOIN players p ON p.id = b.player_id
         WHERE (b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND b.status IN ('confirmed','invited','requested','waitlisted','offered','held') AND s.starts_at >= $3
       UNION ALL SELECT min(d.starts_at) FROM event_registrations r JOIN event_options o ON o.id = r.option_id JOIN event_days d ON d.id = ANY({reg_days_sql("r", "o")}) LEFT JOIN players p ON p.id = r.player_id
         WHERE (r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND (r.status IN ('held','confirmed','waitlisted','offered') OR {opened_spot_sql()}) AND d.status = 'scheduled' AND d.starts_at >= $3
     ) x"""


def bookings_sql() -> str:
    return BOOKINGS.format(shown_b=shown_method_sql("b"))


def signups_sql() -> str:
    return SIGNUPS.format(
        shown_r=shown_method_sql("r"),
        reg_days=reg_days_sql("r", "o"),
        reg_days2=reg_days_sql("r2", "o2"),
        reg_days3=reg_days_sql("r3", "o3"),
        opened=opened_spot_sql(),
        opened2=opened_spot_sql("r2"),
    )
