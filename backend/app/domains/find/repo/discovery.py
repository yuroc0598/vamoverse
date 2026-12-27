from app.domains.bookings.repo.status import SEAT_SQL
from app.domains.coaches.repo.setup import find_provider_sql, listed_session_sql
from app.domains.find.repo.player_visibility import blocks_sql
from app.domains.schedule.repo.sessions import COACH_FREE_SQL, SESSION_SELECT

OPEN_SESSION = (
    "s.status = 'scheduled' AND s.starts_at > now() AND s.starts_at < now() + interval '14 days'\n"
    "  AND o.status = 'active' AND o.visibility = 'public'\n"
    f"  AND (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status IN {SEAT_SQL}) < s.capacity\n"
    f"  AND {COACH_FREE_SQL}"
)

PROVIDERS_SQL = (
    'SELECT pl.utr_singles AS "utrSingles", pl.utr_doubles AS "utrDoubles", pl.ntrp, pl.wtn, pl.utr_profile_id AS "utrProfileId", pl.tier, pr.id, pr.slug, u.id AS "ownerId", u.display_name AS name, pr.headline, pr.home_area AS "homeArea",\n'
    '       pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting",\n'
    '       pr.rate_private_cents AS "ratePrivateCents", pr.rate_hitting_cents AS "rateHittingCents",\n'
    '       pr.safety_status = \'verified\' AS "safetyVerified", pl.ntrp AS "ownNtrp", COALESCE(pl.utr_singles, pl.utr_doubles) AS "ownUtr",\n'
    "       (SELECT min(s.starts_at) FROM sessions s JOIN offerings o ON o.id = s.offering_id\n"
    f"         WHERE s.provider_id = pr.id AND {OPEN_SESSION} AND ($1 = 'any' OR (o.kind = 'hitting') = ($1 = 'hitting'))) AS \"nextOpening\",\n"
    "       (SELECT count(*) FROM sessions s JOIN offerings o ON o.id = s.offering_id\n"
    f"         WHERE s.provider_id = pr.id AND {OPEN_SESSION} AND ($1 = 'any' OR (o.kind = 'hitting') = ($1 = 'hitting')))::int AS \"openSessions\"\n"
    "     FROM providers pr JOIN users u ON u.id = pr.user_id JOIN players pl ON pl.user_id = pr.user_id\n"
    f"     WHERE {find_provider_sql('pr')} AND ($1 = 'any' OR ($1 = 'hitting' AND pr.offers_hitting) OR ($1 = 'coaching' AND pr.offers_coaching))\n"
    "       AND ($2::text IS NULL OR pr.home_area ILIKE '%' || $2 || '%'\n"
    "            OR EXISTS (SELECT 1 FROM courts c WHERE c.provider_id = pr.id AND (c.name ILIKE '%' || $2 || '%' OR c.address ILIKE '%' || $2 || '%')))\n"
    "       AND ($3::text IS NULL OR u.display_name ILIKE '%' || $3 || '%' OR pr.headline ILIKE '%' || $3 || '%' OR pr.bio ILIKE '%' || $3 || '%')\n"
    f"       AND ($4::text IS NULL OR {blocks_sql('$4', 'pr.user_id')})\n"
    '     ORDER BY "nextOpening" NULLS LAST, name, pr.id LIMIT 50'
)

SESSIONS_SQL = (
    f"{SESSION_SELECT}\n"
    f"     WHERE {listed_session_sql('pr', 's')} AND {OPEN_SESSION} AND s.capacity > 1\n"
    "       AND ($1 = 'any' OR (o.kind = 'hitting') = ($1 = 'hitting'))\n"
    "       AND ($2::text IS NULL OR pr.home_area ILIKE '%' || $2 || '%' OR c.name ILIKE '%' || $2 || '%' OR c.address ILIKE '%' || $2 || '%' OR o.location_name ILIKE '%' || $2 || '%')\n"
    "       AND ($3::text IS NULL OR o.title ILIKE '%' || $3 || '%' OR u.display_name ILIKE '%' || $3 || '%')\n"
    f"       AND ($4::text IS NULL OR {blocks_sql('$4', 'pr.user_id')})\n"
    "     ORDER BY s.starts_at, s.id LIMIT 30"
)
