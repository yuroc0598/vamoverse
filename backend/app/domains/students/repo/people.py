from app.domains.accounts.repo.players import coach_photo_part_sql
from app.domains.events.repo.coverage import opened_spot_sql

_PHOTO_SQL = coach_photo_part_sql("$1", "p")

PERSON_SQL = (
    'SELECT p.display_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior,'
    f' {_PHOTO_SQL} AS "photoUrl",'
    " CASE WHEN COALESCE(p.birth_year, date_part('year', p.birth_date)::int) IS NOT NULL THEN date_part('year', $3)::int - COALESCE(p.birth_year, date_part('year', p.birth_date)::int) END AS age,"
    ' u.id AS "contactUserId", u.display_name AS "contactName", u.username AS "contactUsername",'
    " p.removed_at IS NOT NULL AS removed, c.notes,"
    ' p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier'
    " FROM clients c JOIN players p ON p.id = c.player_id JOIN users u ON u.id = COALESCE(p.guardian_user_id, p.user_id)"
    " WHERE c.provider_id = $1 AND c.player_id = $2"
)


BLOCKED_BY_SQL = "SELECT u.id FROM users u WHERE u.id = $1 AND EXISTS (SELECT 1 FROM provider_blocks b WHERE b.provider_id = $2 AND b.user_id = u.id)"

PAST_SESSIONS_SQL = (
    'SELECT s.id AS "sessionId", o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, b.status = \'attended\' AS came'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id"
    " WHERE b.player_id = $1 AND b.provider_id = $2 AND b.status IN ('attended', 'no_show') ORDER BY s.starts_at DESC, s.id DESC LIMIT 30"
)

COMING_LESSONS_SQL = (
    'SELECT s.id AS "sessionId", o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, b.status'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id"
    " WHERE b.player_id = $1 AND b.provider_id = $2 AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz"
    " AND b.status IN ('held','invited','requested','confirmed','waitlisted','offered') ORDER BY s.starts_at, s.id LIMIT 20"
)

COMING_CAMPS_SQL = (
    "SELECT e.id AS \"eventId\", e.title, CASE WHEN r.status = 'invited' THEN 'offered' ELSE r.status END AS status,"
    " (SELECT min(date)::text FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS \"startDate\","
    " (SELECT max(date)::text FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS \"endDate\""
    " FROM event_registrations r JOIN events e ON e.id = r.event_id"
    " WHERE r.player_id = $1 AND e.creator_provider_id = $2 AND e.status = 'published'"
    f" AND (r.status IN ('held','confirmed','waitlisted','offered') OR {opened_spot_sql()})"
    " AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled')"
    " AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > $3::timestamptz ORDER BY 4, e.id"
)


FAMILY_SQL = (
    'SELECT p.id AS "playerId", p.display_name AS name,'
    " CASE WHEN COALESCE(p.birth_year, date_part('year', p.birth_date)::int) IS NOT NULL THEN date_part('year', $3)::int - COALESCE(p.birth_year, date_part('year', p.birth_date)::int) END AS age,"
    f' {_PHOTO_SQL} AS "photoUrl"'
    " FROM clients c JOIN players p ON p.id = c.player_id"
    " WHERE c.provider_id = $1 AND COALESCE(p.guardian_user_id, p.user_id) = (SELECT COALESCE(guardian_user_id, user_id) FROM players WHERE id = $2)"
    " AND (p.removed_at IS NULL OR p.id = $2)"
    " ORDER BY p.guardian_user_id IS NOT NULL, p.display_name, p.id"
)


INVITE_PROVIDER_SQL = "SELECT slug, invite_code AS code FROM providers WHERE id = $1"
