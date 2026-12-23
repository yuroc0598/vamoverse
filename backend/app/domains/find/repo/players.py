from app.domains.app_info.flags import privacy_enabled
from app.domains.find.repo.cities import city_key_sql
from app.domains.find.repo.player_visibility import ADULT_VISIBLE_WHERE, blocks_sql, channel_sql

OWN_CITY_SQL = "SELECT COALESCE(u.city, pr.home_area) AS city FROM users u LEFT JOIN providers pr ON pr.user_id = u.id WHERE u.id = $1"


def search_players_sql() -> str:
    name_col = "name_searchable" if privacy_enabled() else "find_visibility"
    username_col = "find_by_username" if privacy_enabled() else "find_visibility"
    return (
        "WITH near AS (SELECT * FROM unnest($6::text[], $7::float8[]) AS t(key, miles))\n"
        '     SELECT u.id AS "userId", pl.id AS "playerId", pr.id AS "providerId", pr.slug, u.display_name AS name, u.username, u.avatar_url AS "photoUrl",\n'
        '       pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting", place.city,\n'
        '       pl.utr_singles AS "utrSingles", pl.utr_doubles AS "utrDoubles", pl.ntrp, pl.wtn, pl.utr_profile_id AS "utrProfileId", pl.tier\n'
        "     FROM users u LEFT JOIN providers pr ON pr.user_id = u.id LEFT JOIN players pl ON pl.user_id = u.id\n"
        "     CROSS JOIN LATERAL (SELECT CASE WHEN pr.id IS NOT NULL THEN COALESCE(pr.home_area, u.city) ELSE u.city END AS city, COALESCE(u.city, pr.home_area) AS home) place\n"
        f"     LEFT JOIN near ON near.key = {city_key_sql('place.home')}\n"
        "     WHERE u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL\n"
        "       AND (NOT $14::boolean OR u.adult_confirmed_at IS NOT NULL)\n"
        "       AND (CASE WHEN $17::text IS NOT NULL THEN lower(u.email) = $17\n"
        "         WHEN $2::text IS NOT NULL OR $15::text IS NOT NULL\n"
        "         THEN (($2::text IS NOT NULL AND u.phone = $2 AND u.phone_verified_at IS NOT NULL)\n"
        "           OR ($15::text IS NOT NULL AND $16::text IS NOT NULL AND u.phone LIKE '%' || $15 || '%' AND EXISTS (SELECT 1 FROM players pp JOIN clients cc ON cc.player_id = pp.id WHERE (pp.user_id = u.id OR pp.guardian_user_id = u.id) AND cc.provider_id = $16 AND cc.status = 'active' AND pp.removed_at IS NULL))\n"
        "           OR ($2::text IS NULL AND (u.display_name ILIKE '%' || $3 || '%' OR u.username ILIKE '%' || $3 || '%')))\n"
        "         WHEN $8::boolean THEN u.username ILIKE $3::text || '%'\n"
        "         WHEN $3 <> '' THEN u.display_name ILIKE '%' || $3 || '%' OR u.username ILIKE '%' || $3 || '%'\n"
        "         ELSE true END)\n"
        "       AND ($4::boolean OR pr.id IS NOT NULL OR u.plays_tennis\n"
        "         OR $17::text IS NOT NULL OR ($2::text IS NOT NULL AND u.phone = $2 AND u.phone_verified_at IS NOT NULL))\n"
        f"       AND {blocks_sql('$1', 'u.id')}\n"
        f"       AND (NOT ($2::text IS NOT NULL AND u.phone = $2 AND u.phone_verified_at IS NOT NULL) OR {channel_sql('$1', 'find_by_phone')})\n"
        f"       AND (NOT ($17::text IS NOT NULL AND lower(u.email) = $17) OR {channel_sql('$1', 'find_by_email')})\n"
        f"       AND (NOT ($2::text IS NULL AND u.display_name ILIKE '%' || $3 || '%') OR {channel_sql('$1', name_col)})\n"
        f"       AND (NOT (($2::text IS NULL AND u.username ILIKE '%' || $3 || '%') OR ($8::boolean AND u.username ILIKE $3::text || '%')) OR {channel_sql('$1', username_col)})\n"
        "       AND ($9::text IS NULL OR ($9 = 'coach' AND COALESCE(pr.offers_coaching, false)) OR ($9 = 'hitter' AND COALESCE(pr.offers_hitting, false)) OR ($9 = 'player' AND pr.id IS NULL))\n"
        "       AND ($10::text IS NULL OR ($10 = 'low' AND pl.ntrp IS NOT NULL AND pl.ntrp <= 3.5) OR ($10 = 'high' AND pl.ntrp IS NOT NULL AND pl.ntrp >= 4.0))\n"
        f"       AND ($11::text IS NULL OR {city_key_sql('place.home')} = $11)\n"
        "       AND ($12::float8 IS NULL OR (near.miles IS NOT NULL AND near.miles <= $12))\n"
        f'     ORDER BY COALESCE({city_key_sql("place.home")} = $5::text, false) DESC, near.miles NULLS LAST, u.display_name COLLATE "C", u.id LIMIT $13::int'
    )


KIDS_SQL = (
    "SELECT guardian_user_id AS guardian, id AS \"playerId\", display_name AS name, date_part('year', age(birth_date))::int AS age\n"
    "     FROM players WHERE guardian_user_id = ANY($1) AND removed_at IS NULL\n"
    "     AND EXISTS (SELECT 1 FROM clients c WHERE c.player_id = players.id AND c.provider_id = $2 AND c.status = 'active')\n"
    "     ORDER BY display_name, id"
)

STUDENT_IDS_SQL = (
    "SELECT DISTINCT u.id AS id FROM users u\n"
    "     JOIN players p ON p.user_id = u.id OR p.guardian_user_id = u.id\n"
    "     JOIN clients c ON c.player_id = p.id\n"
    "     WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND u.id = ANY($2)"
)

PROFILE_SQL = (
    'SELECT u.id AS "userId", pr.id AS "providerId", pr.slug, u.display_name AS name, u.username, u.avatar_url AS "photoUrl",\n'
    '       pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting",\n'
    '       CASE WHEN pr.id IS NOT NULL THEN COALESCE(pr.home_area, u.city) ELSE u.city END AS city, u.about_me AS "aboutMe",\n'
    '       pl.utr_singles AS "utrSingles", pl.utr_doubles AS "utrDoubles", pl.ntrp, pl.wtn, pl.utr_profile_id AS "utrProfileId", pl.tier\n'
    "     FROM users u LEFT JOIN providers pr ON pr.user_id = u.id LEFT JOIN players pl ON pl.user_id = u.id AND pl.guardian_user_id IS NULL AND pl.removed_at IS NULL\n"
    f"     WHERE {ADULT_VISIBLE_WHERE}"
)

CLIENT_OF_PROVIDER_SQL = (
    "SELECT 1 FROM clients cc JOIN players p ON p.id = cc.player_id\n"
    "    WHERE cc.provider_id = $1 AND cc.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $2 OR p.guardian_user_id = $2)"
)

FIND_BY_PHONE_SQL = "SELECT find_by_phone AS v FROM users WHERE id = $1"
