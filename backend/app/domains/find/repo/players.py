OWN_CITY_SQL = "SELECT COALESCE(u.city, pr.home_area) AS city FROM users u LEFT JOIN providers pr ON pr.user_id = u.id WHERE u.id = $1"


KIDS_SQL = (
    'SELECT guardian_user_id AS guardian, id AS "playerId", display_name AS name,'
    " CASE WHEN COALESCE(birth_year, date_part('year', birth_date)::int) IS NOT NULL THEN date_part('year', $3)::int - COALESCE(birth_year, date_part('year', birth_date)::int) END AS age\n"
    "     FROM players WHERE guardian_user_id = ANY($1) AND removed_at IS NULL\n"
    "     AND EXISTS (SELECT 1 FROM clients c WHERE c.player_id = players.id AND c.provider_id = $2 AND c.status = 'active')\n"
    "     ORDER BY COALESCE(date_part('year', birth_date)::int, birth_year), display_name, id"
)

KID_CARDS_SQL = (
    'SELECT p.id AS "playerId", p.display_name AS name, p.avatar_url AS "photoUrl",'
    ' p.birth_date AS "birthDate", p.birth_year AS "birthYear", p.ntrp, p.utr_singles AS "utrSingles",'
    ' p.utr_doubles AS "utrDoubles", p.wtn, p.utr_profile_id AS "utrProfileId", p.tier'
    " FROM players p WHERE p.id = ANY($1) AND p.removed_at IS NULL"
    " ORDER BY COALESCE(date_part('year', p.birth_date)::int, p.birth_year), p.display_name, p.id"
)

JUNIOR_COUNT_SQL = "SELECT count(*)::int AS n FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL"

SELF_PLAYER_SQL = 'SELECT id AS "playerId", display_name AS name FROM players WHERE user_id = $1 AND guardian_user_id IS NULL AND removed_at IS NULL'

STUDENT_IDS_SQL = (
    "SELECT DISTINCT u.id AS id FROM users u\n"
    "     JOIN players p ON p.user_id = u.id OR p.guardian_user_id = u.id\n"
    "     JOIN clients c ON c.player_id = p.id\n"
    "     WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND u.id = ANY($2)"
)

PROFILE_OPEN_SQL = (
    'SELECT u.id AS "userId", pr.id AS "providerId", pr.slug, u.display_name AS name, u.username, u.avatar_url AS "photoUrl",\n'
    '       pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting",\n'
    '       CASE WHEN pr.id IS NOT NULL THEN COALESCE(pr.home_area, u.city) ELSE u.city END AS city, u.about_me AS "aboutMe", pr.bio AS "coachBio",\n'
    '       pl.utr_singles AS "utrSingles", pl.utr_doubles AS "utrDoubles", pl.ntrp, pl.wtn, pl.utr_profile_id AS "utrProfileId", pl.tier\n'
    "     FROM users u LEFT JOIN providers pr ON pr.user_id = u.id LEFT JOIN players pl ON pl.user_id = u.id AND pl.guardian_user_id IS NULL AND pl.removed_at IS NULL\n"
    "     WHERE u.id = $1 AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL AND u.adult_confirmed_at IS NOT NULL"
)

CLIENT_OF_PROVIDER_SQL = (
    "SELECT 1 FROM clients cc JOIN players p ON p.id = cc.player_id\n"
    "    WHERE cc.provider_id = $1 AND cc.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $2 OR p.guardian_user_id = $2)"
)

FIND_BY_PHONE_SQL = "SELECT find_by_phone AS v FROM users WHERE id = $1"
