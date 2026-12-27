from __future__ import annotations

from app.domains.bookings.repo.status import SEAT_SQL
from app.domains.schedule.repo.sessions import SESSION_SELECT

PROVIDER_SLUG = "SELECT slug FROM providers WHERE id = $1"


OPEN_TIMES = (
    f"{SESSION_SELECT} WHERE s.provider_id = $1 AND o.kind = $2"
    " AND s.status = 'scheduled' AND s.id <> $3 AND s.price_cents = $4"
    " AND s.offering_id = $10 AND s.starts_at > $9::timestamptz"
    " AND s.starts_at < $9::timestamptz + make_interval(days => $5)"
    " AND ($6::text IS NULL OR s.id = $6)"
    f" AND NOT EXISTS (SELECT 1 FROM bookings x WHERE x.session_id = s.id AND x.status IN {SEAT_SQL}"
    " AND ((x.player_id IS NOT NULL AND x.player_id = $7)"
    " OR (x.player_id IS NULL AND x.booked_by_user_id = $8)))"
    " ORDER BY s.starts_at, s.id LIMIT 200"
)


COACH_USER = 'SELECT user_id AS "userId" FROM providers WHERE id = $1'

BOOKED_SPANS = (
    'SELECT s.starts_at AS "startsAt", s.ends_at AS "endsAt"'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id"
    " WHERE b.provider_id = $1 AND b.status = 'confirmed' AND b.id <> $2"
    " AND s.status = 'scheduled' AND s.starts_at < $4 AND s.ends_at > $3"
)

HOSTED_SPANS = (
    'SELECT d.starts_at AS "startsAt", d.ends_at AS "endsAt"'
    " FROM event_days d JOIN events e ON e.id = d.event_id"
    " WHERE d.status = 'scheduled' AND e.status IN ('draft','published')"
    " AND d.starts_at < $2 AND d.ends_at > $1"
    " AND EXISTS (SELECT 1 FROM event_hosts h JOIN providers pr ON pr.user_id = h.user_id"
    " WHERE h.event_id = e.id AND h.status = 'accepted' AND pr.id = $3)"
)

MOVED_FROM = 'SELECT moved_from AS "from" FROM bookings WHERE id = $1'

MOVE_BOOKING = (
    "UPDATE bookings SET session_id = $2, offering_id = $3, moved_by_coach = false, admitted_at = NULL,"
    " moved_at = NULL, move_answered_at = NULL, move_reminded_at = NULL,"
    " moved_from = $4, updated_at = now() WHERE id = $1"
)

ADVISORY_LOCK = "SELECT pg_advisory_xact_lock(hashtext($1))"
