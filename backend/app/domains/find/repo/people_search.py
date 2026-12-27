from app.domains.app_info.flags import privacy_enabled
from app.domains.find.repo.cities import city_key_sql
from app.domains.find.repo.player_visibility import blocks_sql


def pair_connected_sql(viewer: str, target: str) -> str:
    return (
        f"(EXISTS (SELECT 1 FROM connections cn WHERE (cn.user_a = {viewer} AND cn.user_b = {target}) OR (cn.user_b = {viewer} AND cn.user_a = {target}))"
        f" OR (EXISTS (SELECT 1 FROM follows f1 WHERE f1.follower_user_id = {viewer} AND f1.followed_user_id = {target})"
        f" AND EXISTS (SELECT 1 FROM follows f2 WHERE f2.follower_user_id = {target} AND f2.followed_user_id = {viewer})))"
    )


def shared_chat_sql(viewer: str, target: str) -> str:
    direct = (
        "(EXISTS (SELECT 1 FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.kind = 'direct'"
        f" AND ((pr.user_id = {viewer} AND c.direct_user_id = {target}) OR (pr.user_id = {target} AND c.direct_user_id = {viewer}))"
        " AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id)))"
    )
    pair = (
        "(EXISTS (SELECT 1 FROM conversations c WHERE c.kind = 'pair'"
        f" AND ((c.pair_user_a = {viewer} AND c.pair_user_b = {target}) OR (c.pair_user_a = {target} AND c.pair_user_b = {viewer}))"
        " AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id)))"
    )
    return f"({direct} OR {pair})"


def booked_together_sql(viewer: str, target: str) -> str:
    pair = (
        f"(pr.user_id = {viewer} AND (p.user_id = {target} OR p.guardian_user_id = {target}))"
        f" OR (pr.user_id = {target} AND (p.user_id = {viewer} OR p.guardian_user_id = {viewer}))"
    )
    lessons = (
        "(EXISTS (SELECT 1 FROM bookings b JOIN providers pr ON pr.id = b.provider_id JOIN players p ON p.id = b.player_id"
        f" WHERE ({pair}) AND b.status NOT IN ('requested','invited','waitlisted','offered','declined','expired')))"
    )
    camps = (
        "(EXISTS (SELECT 1 FROM event_registrations r JOIN providers pr ON pr.id = r.provider_id JOIN players p ON p.id = r.player_id"
        f" WHERE ({pair}) AND r.status NOT IN ('waitlisted','offered','declined','expired')))"
    )
    return f"({lessons} OR {camps})"


def known_sql(viewer: str, target: str) -> str:
    return f"({pair_connected_sql(viewer, target)} OR {shared_chat_sql(viewer, target)} OR {booked_together_sql(viewer, target)})"


def _level_sql(viewer: str, col: str) -> str:
    return f"(CASE u.{col} WHEN 'everyone' THEN true WHEN 'connections' THEN {pair_connected_sql(viewer, 'u.id')} ELSE false END)"


def channel_sql(viewer: str, col: str) -> str:
    if col == "find_visibility":
        return _level_sql(viewer, col)
    return f"({_level_sql(viewer, 'find_visibility')} AND {_level_sql(viewer, col)})"


FIRST_COURTS_SQL = """SELECT DISTINCT ON (provider_id) provider_id AS "providerId", name
  FROM courts WHERE provider_id = ANY($1) AND active ORDER BY provider_id, sort_order, name, id"""

SELF_LEVEL_SQL = 'SELECT ntrp, utr_singles AS "utrSingles", utr_doubles AS "utrDoubles", wtn, tier FROM players WHERE id = $1 AND removed_at IS NULL'


def search_sql(purpose: str) -> str:
    name_col = "name_searchable" if privacy_enabled() else "find_visibility"
    username_col = "find_by_username" if privacy_enabled() else "find_visibility"
    known = known_sql("$1", "u.id") if purpose in ("new_message", "lesson_pick") else "false"
    adult = "(NOT $14::boolean OR u.adult_confirmed_at IS NOT NULL)" if purpose == "find" else "u.adult_confirmed_at IS NOT NULL"
    self_ok = "true" if purpose == "find" else "u.id <> $1"
    seated = (
        "($4::boolean OR pr.id IS NOT NULL OR u.plays_tennis OR $15::text IS NOT NULL OR $3 <> '' OR $8::boolean"
        " OR ($2::text IS NOT NULL AND u.phone = $2 AND u.phone_verified_at IS NOT NULL))"
        if purpose == "find"
        else "true"
    )
    level_mine = (
        "OR ($10 = 'mine' AND (($16 = 'ntrp' AND COALESCE(pl.ntrp, CASE WHEN pl.tier = 'beginner' THEN 1.5 END) BETWEEN $17::float8 - 0.5 AND $17::float8 + 0.5)"
        " OR ($16 = 'utr_singles' AND pl.utr_singles BETWEEN $17::float8 - 0.5 AND $17::float8 + 0.5)"
        " OR ($16 = 'utr_doubles' AND pl.utr_doubles BETWEEN $17::float8 - 0.5 AND $17::float8 + 0.5)"
        " OR ($16 = 'wtn' AND pl.wtn BETWEEN $17::float8 - 0.5 AND $17::float8 + 0.5)))"
    )
    filters = (
        "AND ($9::text IS NULL OR ($9 = 'coach' AND COALESCE(pr.offers_coaching, false)) OR ($9 = 'hitter' AND COALESCE(pr.offers_hitting, false)) OR ($9 = 'player' AND pr.id IS NULL))\n"
        "       AND ($10::text IS NULL OR ($10 = 'low' AND pl.ntrp IS NOT NULL AND pl.ntrp <= 3.5) OR ($10 = 'high' AND pl.ntrp IS NOT NULL AND pl.ntrp >= 4.0)\n"
        f"       {level_mine})\n"
        f"       AND ($11::text IS NULL OR {city_key_sql('place.home')} = $11)\n"
        "       AND ($12::float8 IS NULL OR (near.miles IS NOT NULL AND near.miles <= $12))"
        if purpose == "find"
        else "AND $4::boolean IS NOT NULL AND $9::text IS NULL AND $10::text IS NULL AND $11::text IS NULL AND $12::float8 IS NULL AND $14::boolean IS NOT NULL AND $16::text IS NULL AND $17::float8 IS NULL"
    )
    return (
        "WITH near AS (SELECT * FROM unnest($6::text[], $7::float8[]) AS t(key, miles))\n"
        '     SELECT u.id AS "userId", pl.id AS "playerId", pr.id AS "providerId", pr.slug, u.display_name AS name, u.username, u.avatar_url AS "photoUrl",\n'
        '       pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting", place.city,\n'
        '       pl.utr_singles AS "utrSingles", pl.utr_doubles AS "utrDoubles", pl.ntrp, pl.wtn, pl.utr_profile_id AS "utrProfileId", pl.tier\n'
        "     FROM users u LEFT JOIN providers pr ON pr.user_id = u.id LEFT JOIN players pl ON pl.user_id = u.id\n"
        "     CROSS JOIN LATERAL (SELECT CASE WHEN pr.id IS NOT NULL THEN COALESCE(pr.home_area, u.city) ELSE u.city END AS city, COALESCE(u.city, pr.home_area) AS home) place\n"
        f"     LEFT JOIN near ON near.key = {city_key_sql('place.home')}\n"
        "     WHERE u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL AND (NOT u.setup_open OR (pr.id IS NOT NULL AND u.display_name <> 'Player'))\n"
        f"       AND {adult}\n"
        f"       AND {self_ok}\n"
        "       AND (CASE WHEN $15::text IS NOT NULL THEN lower(u.email) = $15\n"
        "         WHEN $2::text IS NOT NULL THEN u.phone = $2 AND u.phone_verified_at IS NOT NULL\n"
        "         WHEN $8::boolean THEN u.username ILIKE $3::text || '%'\n"
        "         WHEN $3 <> '' THEN u.display_name ILIKE '%' || $3 || '%' OR u.username ILIKE '%' || $3 || '%'\n"
        "         ELSE true END)\n"
        f"       AND {seated}\n"
        f"       AND {blocks_sql('$1', 'u.id')}\n"
        f"       AND (NOT ($2::text IS NOT NULL AND u.phone = $2 AND u.phone_verified_at IS NOT NULL) OR {channel_sql('$1', 'find_by_phone')})\n"
        f"       AND (NOT ($15::text IS NOT NULL AND lower(u.email) = $15) OR {channel_sql('$1', 'find_by_email')})\n"
        f"       AND (NOT ($2::text IS NULL AND $15::text IS NULL AND u.display_name ILIKE '%' || $3 || '%') OR {channel_sql('$1', name_col)} OR {known})\n"
        f"       AND (NOT (($2::text IS NULL AND $15::text IS NULL AND u.username ILIKE '%' || $3 || '%') OR ($8::boolean AND u.username ILIKE $3::text || '%')) OR {channel_sql('$1', username_col)} OR {known})\n"
        f"       {filters}\n"
        f'     ORDER BY COALESCE({city_key_sql("place.home")} = $5::text, false) DESC, near.miles NULLS LAST, u.display_name COLLATE "C", u.id LIMIT $13::int'
    )
