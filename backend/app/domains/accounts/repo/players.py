from app.domains.accounts.repo.photo_policy import photo_user_ok_part
from app.domains.bookings.repo.status import UNSETTLED_SQL

PLAYER_COLUMNS = """p.id, p.user_id AS "userId", p.guardian_user_id AS "guardianUserId",
  p.display_name AS "displayName", p.birth_date AS "birthDate", p.birth_year AS "birthYear", p.gender,
  p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier"""


def player_photo_part_sql(p: str) -> str:
    return f"CASE WHEN {p}.guardian_user_id IS NOT NULL THEN {p}.avatar_url ELSE (SELECT avatar_url FROM users WHERE id = {p}.user_id) END"


def coach_photo_part_sql(provider: str, p: str) -> str:
    return f"CASE WHEN {p}.removed_at IS NULL AND EXISTS (SELECT 1 FROM clients pc WHERE pc.provider_id = {provider} AND pc.player_id = {p}.id AND pc.status = 'active') THEN {player_photo_part_sql(p)} END"


def active_client_sql(provider: str, p: str) -> str:
    return f"{p}.removed_at IS NULL AND EXISTS (SELECT 1 FROM clients pc WHERE pc.provider_id = {provider} AND pc.player_id = {p}.id AND pc.status = 'active')"


def coach_viewer_sql(provider: str) -> str:
    return f"(SELECT cp.user_id FROM providers cp WHERE cp.id = {provider})"


def coach_adult_photo_sql(provider: str, p: str) -> str:
    return f"""CASE WHEN {p}.guardian_user_id IS NULL AND {active_client_sql(provider, p)} THEN
     (SELECT u.avatar_url FROM users u WHERE u.id = {p}.user_id AND {photo_user_ok_part(coach_viewer_sql(provider))}) END"""


def coach_payer_photo_sql(provider: str, p: str, payer: str) -> str:
    return f"""CASE WHEN {p}.guardian_user_id IS NULL AND {p}.user_id = {payer}.id AND {active_client_sql(provider, p)} THEN
     (SELECT u.avatar_url FROM users u WHERE u.id = {payer}.id AND {photo_user_ok_part(coach_viewer_sql(provider))}) END"""


def coach_connected_payer_photo_sql(provider: str, payer: str) -> str:
    return f"""(SELECT u.avatar_url FROM users u WHERE u.id = {payer}.id AND u.id <> {coach_viewer_sql(provider)} AND {photo_user_ok_part(coach_viewer_sql(provider))}
     AND EXISTS (SELECT 1 FROM connections cn WHERE (cn.user_a = {coach_viewer_sql(provider)} AND cn.user_b = u.id) OR (cn.user_a = u.id AND cn.user_b = {coach_viewer_sql(provider)})))"""


def settling_sql(p: str, now: str = "$2") -> str:
    return f"EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_id = {p} AND {UNSETTLED_SQL} AND b.status NOT IN ('invited','requested') AND s.ends_at <= {now}::timestamptz)"


def upcoming_count_sql(p: str, now: str = "$2") -> str:
    return f"""((SELECT count(*) FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_id = {p} AND {UNSETTLED_SQL} AND b.status NOT IN ('invited','requested') AND s.ends_at > {now}::timestamptz)
  + (SELECT count(*) FROM event_registrations r JOIN events e ON e.id = r.event_id
     WHERE r.player_id = {p} AND r.status IN ('held','confirmed','waitlisted','offered') AND e.status IN ('draft','published')
       AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > {now}::timestamptz))::int"""


BY_ID = f"SELECT {PLAYER_COLUMNS} FROM players p WHERE p.id = $1"

MANAGED_BY_ID = f"SELECT {PLAYER_COLUMNS} FROM players p WHERE p.id = $1 AND p.removed_at IS NULL FOR SHARE OF p"

LIVE_LOCK = "SELECT 1 FROM players WHERE id = $1 AND removed_at IS NULL FOR SHARE"


FAMILY_LIST = f"""SELECT {PLAYER_COLUMNS}, {upcoming_count_sql("p.id")} AS "upcomingCount", {settling_sql("p.id")} AS settling, CASE WHEN p.guardian_user_id IS NOT NULL THEN p.avatar_url ELSE (SELECT avatar_url FROM users WHERE id = p.user_id) END AS "photoUrl"
     FROM players p WHERE (p.user_id = $1 OR p.guardian_user_id = $1) AND p.removed_at IS NULL
     ORDER BY p.guardian_user_id IS NOT NULL, COALESCE(date_part('year', p.birth_date)::int, p.birth_year), p.display_name, p.id"""


RENAME_PLAYER = 'UPDATE players SET display_name = $2, updated_at = now() WHERE id = $1 RETURNING user_id AS "userId"'

FAMILY_USER_SQL = "SELECT COALESCE(p.guardian_user_id, p.user_id) FROM players p WHERE p.id = $1"

BOOKING_COACH_SQL = "SELECT pr.user_id FROM providers pr WHERE pr.id = bookings.provider_id"

BOOKING_BLOCKED_SQL = f"""EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = ({FAMILY_USER_SQL}) AND ub.blocked_user_id = ({BOOKING_COACH_SQL}))
  OR (ub.blocker_user_id = ({BOOKING_COACH_SQL}) AND ub.blocked_user_id = ({FAMILY_USER_SQL})))
  OR EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = bookings.provider_id AND pb.user_id = ({FAMILY_USER_SQL}))"""

BOOKING_NAMES = f"UPDATE bookings SET player_name = $2, updated_at = now() WHERE player_id = $1 AND NOT ({BOOKING_BLOCKED_SQL})"


REG_COACH_SQL = "SELECT pr.user_id FROM providers pr JOIN events e ON e.creator_provider_id = pr.id WHERE e.id = event_registrations.event_id"

REG_BLOCKED_SQL = f"""EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = ({FAMILY_USER_SQL}) AND ub.blocked_user_id = ({REG_COACH_SQL}))
  OR (ub.blocker_user_id = ({REG_COACH_SQL}) AND ub.blocked_user_id = ({FAMILY_USER_SQL})))
  OR EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = (SELECT e.creator_provider_id FROM events e WHERE e.id = event_registrations.event_id) AND pb.user_id = ({FAMILY_USER_SQL}))"""

REGISTRATION_NAMES = f"UPDATE event_registrations SET player_name = $2, updated_at = now() WHERE player_id = $1 AND NOT ({REG_BLOCKED_SQL})"

FORGET_NAMES = "UPDATE bookings SET player_name = 'Removed player', updated_at = now() WHERE player_id = ANY($1)"

PLAYS_TENNIS = "UPDATE users SET plays_tennis = true WHERE id = $1"

SIBLING_NAMES = "SELECT id, display_name AS name FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL"
SIBLING_IDENTITY = (
    "SELECT id, display_name AS name, birth_date AS date, birth_year AS year FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL ORDER BY id"
)

OPEN_REQUESTS = """SELECT b.player_id AS "playerId", b.provider_id AS "providerId", u.display_name AS "coachName",
       b.created_at AS "at", b.id AS "rid"
     FROM bookings b JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     WHERE b.player_id = ANY($1) AND b.status = 'requested'
     UNION ALL
     SELECT lr.player_id AS "playerId", lr.coach_provider_id AS "providerId", u.display_name AS "coachName",
       lr.created_at AS "at", lr.id AS "rid"
     FROM lesson_requests lr JOIN providers pr ON pr.id = lr.coach_provider_id JOIN users u ON u.id = pr.user_id
     WHERE lr.player_id = ANY($1) AND lr.status IN ('requested', 'waitlisted')
       AND NOT EXISTS (SELECT 1 FROM bookings b2 WHERE b2.player_id = lr.player_id AND b2.provider_id = lr.coach_provider_id AND b2.status = 'requested')
     ORDER BY "at", "rid"
     """

CHILD_COACHES = """SELECT c.player_id AS "playerId", c.provider_id AS "providerId", u.display_name AS name
     FROM clients c JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id
     WHERE c.player_id = ANY($1) AND c.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = pr.id AND pb.user_id = $2)
       AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = pr.user_id AND ub.blocked_user_id = $2)
         OR (ub.blocker_user_id = $2 AND ub.blocked_user_id = pr.user_id)) ORDER BY name"""

GUARDIAN_NAME = "SELECT display_name AS name FROM users WHERE id = $1"
