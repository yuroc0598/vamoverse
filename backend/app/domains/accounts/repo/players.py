from app.domains.accounts.repo.photo_policy import photo_user_ok_part
from app.domains.bookings.repo.status import OPEN_SQL, UNSETTLED_SQL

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


def settling_sql(p: str) -> str:
    return f"EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_id = {p} AND {UNSETTLED_SQL} AND b.status <> 'invited' AND s.ends_at <= now())"


def upcoming_count_sql(p: str) -> str:
    return f"""((SELECT count(*) FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_id = {p} AND {UNSETTLED_SQL} AND b.status <> 'invited' AND s.ends_at > now())
  + (SELECT count(*) FROM event_registrations r JOIN events e ON e.id = r.event_id
     WHERE r.player_id = {p} AND r.status IN ('held','confirmed','waitlisted','offered') AND e.status IN ('draft','published')
       AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > now()))::int"""


BY_ID = f"SELECT {PLAYER_COLUMNS} FROM players p WHERE p.id = $1"

MANAGED_BY_ID = f"SELECT {PLAYER_COLUMNS} FROM players p WHERE p.id = $1 AND p.removed_at IS NULL FOR SHARE OF p"

LIVE_LOCK = "SELECT 1 FROM players WHERE id = $1 AND removed_at IS NULL FOR SHARE"


FAMILY_LIST = f"""SELECT {PLAYER_COLUMNS}, {upcoming_count_sql("p.id")} AS "upcomingCount", {settling_sql("p.id")} AS settling, CASE WHEN p.guardian_user_id IS NOT NULL THEN p.avatar_url ELSE (SELECT avatar_url FROM users WHERE id = p.user_id) END AS "photoUrl"
     FROM players p WHERE (p.user_id = $1 OR p.guardian_user_id = $1) AND p.removed_at IS NULL
     ORDER BY p.guardian_user_id IS NOT NULL, p.display_name, p.id"""


RENAME_PLAYER = 'UPDATE players SET display_name = $2, updated_at = now() WHERE id = $1 RETURNING user_id AS "userId"'

BOOKING_NAMES = f"UPDATE bookings SET player_name = $2, updated_at = now() WHERE player_id = $1 AND status IN {OPEN_SQL}"


REGISTRATION_NAMES = (
    "UPDATE event_registrations SET player_name = $2, updated_at = now() WHERE player_id = $1 AND status IN ('held','confirmed','waitlisted','offered')"
)

FORGET_NAMES = "UPDATE bookings SET player_name = 'Removed player', updated_at = now() WHERE player_id = ANY($1)"

PLAYS_TENNIS = "UPDATE users SET plays_tennis = true WHERE id = $1"
