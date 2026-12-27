from app.domains.bookings.repo.status import SEAT_SQL
from app.domains.events.repo.events import REG_OPEN_SQL

INVITE_LINK_SQL = (
    'SELECT p.display_name AS "displayName", g.display_name AS "guardianName",'
    ' COALESCE(p.guardian_user_id, p.user_id) AS "contactUserId", p.guardian_user_id IS NOT NULL AS junior'
    " FROM clients c JOIN players p ON p.id = c.player_id LEFT JOIN users g ON g.id = p.guardian_user_id"
    " WHERE c.provider_id = $1 AND c.player_id = $2 AND c.status = 'active' AND p.removed_at IS NULL"
)

PRIVATE_SETUP_SQL = (
    'SELECT pr.offers_coaching AS coaching, pr.rate_private_cents AS "rateCents", pr.private_minutes AS minutes,'
    " EXISTS (SELECT 1 FROM provider_hours ph WHERE ph.provider_id = pr.id) AS hours"
    " FROM providers pr WHERE pr.id = $1"
)

GROUP_OPTIONS_SQL = (
    'SELECT o.id AS "offeringId", o.kind, o.title, o.repeat_weekdays AS weekdays, o.start_time::text AS "startTime", ns.id AS "sessionId"'
    " FROM offerings o"
    " JOIN LATERAL (SELECT s.id, s.starts_at FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled'"
    " AND s.starts_at > $3::timestamptz ORDER BY s.starts_at LIMIT 1) ns ON true"
    " WHERE o.provider_id = $1 AND o.status = 'active' AND o.kind IN ('group', 'semi_private')"
    " AND NOT EXISTS (SELECT 1 FROM bookings b JOIN sessions bs ON bs.id = b.session_id"
    " WHERE b.offering_id = o.id AND b.player_id = $2 AND b.status IN ('confirmed','invited','requested','held') AND bs.starts_at > $3::timestamptz)"
    " ORDER BY ns.starts_at, o.id LIMIT 50"
)


SAME_GENDER_SQL = (
    f"SELECT count(*)::int AS n FROM bookings b JOIN players p ON p.id = b.player_id WHERE b.session_id = $1 AND b.status IN {SEAT_SQL} AND p.gender = $2"
)

OPEN_REG_SQL = f"SELECT 1 FROM event_registrations r WHERE r.event_id = $1 AND r.player_id = $2 AND r.status IN {REG_OPEN_SQL}"

EVENT_SCHEDULED_DAYS_SQL = (
    'SELECT date::text AS "date", starts_at AS "startsAt", ends_at AS "endsAt" FROM event_days'
    " WHERE event_id = $1 AND status = 'scheduled' ORDER BY starts_at"
)
