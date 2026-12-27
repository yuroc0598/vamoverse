from app.domains.events.repo.coverage import reg_days_sql
from app.domains.schedule.repo.places import SESSION_PLACE

INSERT_FEED = "INSERT INTO calendar_feeds (user_id, token) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING"

SELECT_FEED = 'SELECT token, COALESCE(rotated_at, created_at) AS "createdAt" FROM calendar_feeds WHERE user_id = $1'

RESET_FEED = """INSERT INTO calendar_feeds (user_id, token) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET token = $2, rotated_at = now(), last_fetched_at = NULL"""

TOUCH_FEED = 'UPDATE calendar_feeds SET last_fetched_at = now() WHERE token = $1 RETURNING user_id AS "userId"'

TEACHING = (
    """SELECT s.id, o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status, s.updated_at AS "updatedAt", """
    + SESSION_PLACE
    + """ AS location,
       (SELECT string_agg(b.player_name, ', ' ORDER BY b.player_name) FROM bookings b WHERE b.session_id = s.id AND b.status IN ('confirmed','attended','held','offered','invited')) AS names
     FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = s.provider_id LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id
     WHERE pr.user_id = $1 AND s.starts_at BETWEEN now() - interval '30 days' AND now() + interval '180 days'
       AND (s.status <> 'cancelled' OR s.updated_at > now() - interval '7 days')
       AND (s.capacity > 1 OR EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ('confirmed','attended','held','offered','invited')))"""
)


def hosting_sql() -> str:
    return f"""SELECT d.id, e.id AS "eventId", e.title, d.starts_at AS "startsAt", d.ends_at AS "endsAt", (d.status = 'cancelled' OR e.status = 'cancelled') AS cancelled,
       COALESCE(dc.name, d.location_name, c.name, e.location_name) AS location,
       (SELECT count(*) FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE r.event_id = e.id AND d.id = ANY({reg_days_sql("r", "o")}) AND r.status = 'confirmed')::int AS "signedUp"
     FROM event_days d JOIN events e ON e.id = d.event_id JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted'
     LEFT JOIN courts c ON c.id = e.court_id LEFT JOIN courts dc ON dc.id = d.court_id
     WHERE e.status IN ('published','completed','cancelled') AND d.starts_at BETWEEN now() - interval '30 days' AND now() + interval '180 days'
       AND (d.status = 'scheduled' AND e.status <> 'cancelled' OR e.updated_at > now() - interval '7 days')"""


BOOKED = (
    """SELECT b.id, o.title, u.display_name AS coach, b.player_name AS player, s.starts_at AS "startsAt", s.ends_at AS "endsAt",
       (s.status = 'cancelled' OR b.status IN ('cancelled','late_cancelled','expired','declined')) AS cancelled, """
    + SESSION_PLACE
    + """ AS location
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id
     JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = b.player_id LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id
     WHERE (b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND pr.user_id <> $1 AND s.starts_at BETWEEN now() - interval '30 days' AND now() + interval '180 days'
       AND b.status IN ('confirmed','attended','no_show','cancelled','late_cancelled')
       AND (b.status IN ('confirmed','attended','no_show') AND s.status <> 'cancelled' OR b.updated_at > now() - interval '7 days' OR s.updated_at > now() - interval '7 days')"""
)


def signed_up_sql() -> str:
    return f"""SELECT r.id, d.id AS "dayId", e.title, r.player_name AS player, d.starts_at AS "startsAt", d.ends_at AS "endsAt",
       (d.status = 'cancelled' OR e.status = 'cancelled' OR r.status <> 'confirmed') AS cancelled, COALESCE(dc.name, d.location_name, c.name, e.location_name) AS location
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id JOIN event_days d ON d.id = ANY({reg_days_sql("r", "o")}) JOIN events e ON e.id = r.event_id
     LEFT JOIN players p ON p.id = r.player_id LEFT JOIN courts c ON c.id = e.court_id LEFT JOIN courts dc ON dc.id = d.court_id
     WHERE (r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND d.starts_at BETWEEN now() - interval '30 days' AND now() + interval '180 days'
       AND r.status IN ('confirmed','cancelled','withdrawn')
       AND (r.status = 'confirmed' AND d.status = 'scheduled' AND e.status <> 'cancelled' OR r.updated_at > now() - interval '7 days' OR e.updated_at > now() - interval '7 days')"""


FEED_USER = "SELECT display_name AS name FROM users WHERE id = $1"
