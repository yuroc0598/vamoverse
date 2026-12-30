from datetime import datetime

from app.domains.bookings.repo.status import SEAT_SQL
from app.domains.coaches.repo.setup import find_provider_sql, listed_session_sql
from app.domains.events.repo.coverage import opened_spot_sql
from app.domains.schedule.repo.sessions import COACH_FREE_SQL, SESSION_SELECT

SEARCH_SESSIONS_SQL = (
    f"{SESSION_SELECT}\n"
    f"     WHERE {listed_session_sql('pr', 's')} AND s.status = 'scheduled' AND s.starts_at > COALESCE($16::timestamptz, now())\n"
    "       AND s.starts_at < COALESCE($16::timestamptz, now()) + make_interval(days => CASE WHEN $12::date IS NULL THEN $9::int ELSE $15::int END)\n"
    "       AND ($12::date IS NULL OR s.starts_at < GREATEST(COALESCE($16::timestamptz, now()) + make_interval(days => $9::int),\n"
    "         ($12::date + 1)::timestamp AT TIME ZONE o.timezone))\n"
    "       AND o.status = 'active' AND o.visibility = 'public' AND " + COACH_FREE_SQL + "\n"
    f"       AND NOT (o.kind = 'private' AND (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status IN {SEAT_SQL}) >= s.capacity)\n"
    "       AND u.deleted_at IS NULL\n"
    "       AND ($1::text IS NULL OR (pr.user_id <> $1\n"
    "         AND NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = pr.id AND pb.user_id = $1)\n"
    "         AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = $1 AND ub.blocked_user_id = pr.user_id) OR (ub.blocker_user_id = pr.user_id AND ub.blocked_user_id = $1))))\n"
    "       AND ($2::text IS NULL OR o.title ILIKE '%' || $2 || '%' OR u.display_name ILIKE '%' || $2 || '%' OR pr.home_area ILIKE '%' || $2 || '%'\n"
    "            OR c.name ILIKE '%' || $2 || '%' OR c.address ILIKE '%' || $2 || '%' OR o.location_name ILIKE '%' || $2 || '%')\n"
    "       AND ($3::text IS NULL OR pr.home_area ILIKE '%' || $3 || '%' OR c.name ILIKE '%' || $3 || '%' OR c.address ILIKE '%' || $3 || '%' OR o.location_name ILIKE '%' || $3 || '%')\n"
    "       AND o.kind = ANY($4::text[])\n"
    "       AND ($5::int IS NULL OR s.price_cents <= $5)\n"
    "       AND ($10::int IS NULL OR s.price_cents >= $10)\n"
    "       AND ($11::date IS NULL OR (s.starts_at AT TIME ZONE o.timezone)::date BETWEEN $11::date AND $12::date)\n"
    "       AND ($13::int IS NULL OR (extract(hour FROM s.starts_at AT TIME ZONE o.timezone) * 60 + extract(minute FROM s.starts_at AT TIME ZONE o.timezone))::int BETWEEN $13::int AND $14::int)\n"
    "       AND ($6::int[] IS NULL OR extract(dow FROM s.starts_at AT TIME ZONE o.timezone)::int = ANY($6::int[]))\n"
    "       AND ($7::text[] IS NULL OR (CASE WHEN extract(hour FROM s.starts_at AT TIME ZONE o.timezone) < 12 THEN 'morning'\n"
    "              WHEN extract(hour FROM s.starts_at AT TIME ZONE o.timezone) < 17 THEN 'afternoon' ELSE 'evening' END) = ANY($7::text[]))\n"
    "       AND ($8::text IS NULL OR (CASE WHEN $8 = 'adults' THEN o.audience IN ('adults', 'all') ELSE o.audience IN ('juniors', 'all') END))\n"
    "     ORDER BY s.starts_at, s.id LIMIT 400"
)


OWN_SLUG_SQL = "SELECT slug FROM providers WHERE id = $1"

HOSTS_SQL = (
    'SELECT pr.slug, u.avatar_url AS "photoUrl",\n'
    "       (u.deleted_at IS NOT NULL OR ($2::text IS NOT NULL AND (EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = pr.id AND pb.user_id = $2)\n"
    "         OR EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = $2 AND ub.blocked_user_id = pr.user_id) OR (ub.blocker_user_id = pr.user_id AND ub.blocked_user_id = $2))))) AS hidden\n"
    "     FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.slug = ANY($1::text[])"
)

OFFERING_ROWS_SQL = 'SELECT id, repeat_weekdays AS weekdays, start_time::text AS "startTime" FROM offerings WHERE id = ANY($1::text[])'

PHOTO_ROWS_SQL = 'SELECT pr.id, u.avatar_url AS "photoUrl" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = ANY($1::text[])'

FAMILY_SQL = "SELECT id FROM players WHERE user_id = $1 OR guardian_user_id = $1"

BOOKED_SESSIONS_SQL = """SELECT DISTINCT session_id AS id FROM bookings
  WHERE session_id = ANY($1) AND player_id = ANY($2) AND (status = 'confirmed' OR (status = 'held' AND hold_expires_at > now()))"""

BOOKED_EVENTS_SQL = "SELECT DISTINCT event_id AS id FROM event_registrations WHERE event_id = ANY($1) AND player_id = ANY($2) AND status = 'confirmed'"

ENROLLED_SESSIONS_SQL = """SELECT b.session_id AS "id", b.player_id AS "playerId", p.display_name AS name
  FROM bookings b JOIN players p ON p.id = b.player_id
  WHERE b.session_id = ANY($1) AND b.player_id = ANY($2) AND p.removed_at IS NULL
    AND (b.status = 'confirmed' OR (b.status = 'held' AND b.hold_expires_at > now()))
  ORDER BY p.display_name, b.player_id"""

HELD_SPOTS_SQL = """SELECT b.session_id AS "id", b.player_id AS "playerId", p.display_name AS name, b.status,
   b.id AS "bookingId", b.offer_expires_at AS "offerExpiresAt", s.starts_at AS "startsAt", o.timezone
  FROM bookings b JOIN players p ON p.id = b.player_id JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
  WHERE b.session_id = ANY($1) AND b.player_id = ANY($2) AND p.removed_at IS NULL
    AND (b.status = 'invited' OR (b.status = 'offered' AND b.offer_expires_at > now()))
  ORDER BY p.display_name, b.player_id"""

WAITLIST_POSITIONS_SQL = """SELECT b.session_id AS "id", (1 + count(w.id)::int) AS "pos"
  FROM bookings b LEFT JOIN bookings w ON w.session_id = b.session_id AND w.status = 'waitlisted'
    AND (w.waitlisted_at, w.created_at, w.id) < (b.waitlisted_at, b.created_at, b.id)
  WHERE b.session_id = ANY($1) AND b.player_id = $2 AND b.status = 'waitlisted'
  GROUP BY b.session_id, b.waitlisted_at, b.created_at, b.id"""

ENROLLED_EVENTS_SQL = """SELECT r.event_id AS "id", r.player_id AS "playerId", COALESCE(p.display_name, r.player_name) AS name
  FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id
  WHERE r.event_id = ANY($1) AND r.player_id = ANY($2)
    AND (r.status = 'confirmed' OR (r.status = 'held' AND r.hold_expires_at > now()))
  ORDER BY name, r.player_id"""


HELD_EVENT_SPOTS_SQL = f"""SELECT r.event_id AS "id", r.player_id AS "playerId", COALESCE(p.display_name, r.player_name) AS name,
   r.id AS "registrationId", r.offer_expires_at AS "heldUntil", e.timezone, (r.status = 'offered' OR {opened_spot_sql()}) AS opened
  FROM event_registrations r JOIN events e ON e.id = r.event_id LEFT JOIN players p ON p.id = r.player_id
  WHERE r.event_id = ANY($1) AND r.player_id = ANY($2) AND r.status IN ('offered','invited') AND r.offer_expires_at > now()
  ORDER BY name, r.player_id"""


PEOPLE_SQL = (
    'SELECT pr.id AS "providerId", pr.user_id AS "userId", pr.slug, u.display_name AS name, u.avatar_url AS "photoUrl", pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting",\n'
    "       pr.home_area AS area, ARRAY[pr.rate_private_cents, pr.rate_semi_private_cents, pr.rate_group_cents, pr.rate_hitting_cents] AS rates,\n"
    '       pl.utr_singles AS "utrSingles", pl.utr_doubles AS "utrDoubles", pl.ntrp, pl.wtn, pl.utr_profile_id AS "utrProfileId", pl.tier\n'
    "     FROM providers pr JOIN users u ON u.id = pr.user_id LEFT JOIN players pl ON pl.user_id = pr.user_id\n"
    f"     WHERE {find_provider_sql('pr', 'COALESCE($4::timestamptz, now())')} AND ($1::text IS NULL OR pr.user_id <> $1)\n"
    "       AND ($2::text IS NULL OR u.display_name ILIKE '%' || $2 || '%' OR pr.headline ILIKE '%' || $2 || '%' OR pr.home_area ILIKE '%' || $2 || '%'\n"
    "            OR EXISTS (SELECT 1 FROM courts c WHERE c.provider_id = pr.id AND (c.name ILIKE '%' || $2 || '%' OR c.address ILIKE '%' || $2 || '%')))\n"
    "       AND ($3::text IS NULL OR pr.home_area ILIKE '%' || $3 || '%'\n"
    "            OR EXISTS (SELECT 1 FROM courts c WHERE c.provider_id = pr.id AND (c.name ILIKE '%' || $3 || '%' OR c.address ILIKE '%' || $3 || '%')))\n"
    "     LIMIT 200"
)


YOUR_COACHES_SQL = (
    'SELECT DISTINCT pr.id AS "providerId", pr.slug, u.display_name AS name, u.avatar_url AS "photoUrl"\n'
    "     FROM clients c JOIN players p ON p.id = c.player_id JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id\n"
    "     WHERE c.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $1 OR p.guardian_user_id = $1) AND pr.user_id <> $1\n"
    "       AND NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = pr.id AND pb.user_id = $1)\n"
    "       AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = pr.user_id AND ub.blocked_user_id = $1)\n"
    "         OR (ub.blocker_user_id = $1 AND ub.blocked_user_id = pr.user_id)) ORDER BY name, pr.id"
)

RATES_SQL = 'SELECT rate_semi_private_cents AS semi, rate_group_cents AS "group" FROM providers WHERE id = $1'

COURTS_SQL = "SELECT id, name, address FROM courts WHERE provider_id = $1 ORDER BY sort_order, name, id"


def page_sessions_sql(at: datetime | None) -> str:
    window_where = (
        "s.starts_at > now() AND s.starts_at < now() + interval '14 days'"
        if at is None
        else "s.starts_at > COALESCE($2::timestamptz, now()) AND s.starts_at < COALESCE($2::timestamptz, now()) + interval '14 days'"
    )
    return (
        f"{SESSION_SELECT} WHERE s.provider_id = $1 AND s.status = 'scheduled' AND o.status = 'active' AND o.visibility = 'public'\n"
        f"       AND {window_where} AND {COACH_FREE_SQL} ORDER BY s.starts_at, s.id"
    )


def groups_sql(at: datetime | None) -> str:
    next_where = "s.starts_at > now()" if at is None else "s.starts_at > COALESCE($2::timestamptz, now())"
    return (
        'SELECT o.id AS "offeringId", o.title, o.repeat_weekdays AS weekdays, o.start_time::text AS "startTime", o.level_system AS "levelSystem", o.level_min::float AS "levelMin",\n'
        '       o.level_max::float AS "levelMax", o.level_tiers AS "levelTiers", o.price_cents AS "priceCents", o.duration_minutes AS "durationMinutes",\n'
        '       COALESCE(o.location_name, c.name) AS "locationName",\n'
        f"       (SELECT s.id FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled' AND {next_where} ORDER BY s.starts_at, s.id LIMIT 1) AS \"nextSessionId\"\n"
        "     FROM offerings o LEFT JOIN courts c ON c.id = o.court_id WHERE o.provider_id = $1 AND o.kind = 'group' AND o.status = 'active' AND o.visibility = 'public' AND cardinality(o.repeat_weekdays) > 0\n"
        "     ORDER BY o.title, o.id"
    )


LISTED_IDS_SQL = "SELECT id FROM events WHERE id = ANY($1::text[]) AND listed"


MIXED_DOUBLES_COUNT_SQL = (
    "SELECT count(*)::int AS n FROM bookings b JOIN players p ON p.id = b.player_id\n"
    f"        WHERE b.session_id = $1 AND b.status IN {SEAT_SQL} AND p.gender = $2"
)
