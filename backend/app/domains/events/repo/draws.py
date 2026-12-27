MATCH_COLUMNS = (
    'id, option_id AS "optionId", round, position, entry_a AS a, entry_b AS b, '
    'next_match_id AS next, next_slot AS slot, starts_at AS "startsAt",\n'
    "  court_label AS court, status, outcome, sets, match_tiebreak AS tb, winner"
)

DIVISION_GET = 'SELECT id, event_id AS "eventId", label, format, level_system AS "levelSystem" FROM event_options WHERE id = $1'


def entrants_sql(seeded: bool) -> str:
    where = "r.seed IS NOT NULL" if seeded else "r.status = 'confirmed'"
    return (
        'SELECT r.id, r.partner_registration_id AS "partnerId", r.player_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior,\n'
        '       r.photo_consent AS "photoConsent", r.seed, r.booked_by_user_id AS "bookedBy",\n'
        '       p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier\n'
        "     FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id\n"
        f"     WHERE r.option_id = $1 AND {where} ORDER BY r.created_at, r.id"
    )


DELETE_MATCHES = "DELETE FROM event_matches WHERE option_id = $1"

SET_SEED = "UPDATE event_registrations SET seed = $2 WHERE id = ANY($1)"

INSERT_MATCH_RR = "INSERT INTO event_matches (id, option_id, round, position, entry_a, entry_b) VALUES ($1, $2, $3, $4, $5, $6)"

INSERT_MATCH_SE = "INSERT INTO event_matches (id, option_id, round, position, next_match_id, next_slot) VALUES ($1, $2, $3, $4, $5, $6)"

SET_ENTRIES = "UPDATE event_matches SET entry_a = $2, entry_b = $3 WHERE id = $1"

SET_BYE = "UPDATE event_matches SET status = 'completed', outcome = 'bye', winner = $2 WHERE id = $1"

ADVANCE_GET = "SELECT next_match_id AS next, next_slot AS slot, winner, entry_a AS a, entry_b AS b FROM event_matches WHERE id = $1"


def advance_set(slot: str) -> str:
    return f"UPDATE event_matches SET entry_{slot} = $2, updated_at = now() WHERE id = $1"


WALKOVER_NEXT = "UPDATE event_matches SET status = 'completed', outcome = 'walkover', winner = $2, updated_at = now() WHERE id = $1"

IS_OUT = "SELECT 1 FROM event_registrations WHERE id = ANY($1) AND status IN ('withdrawn','cancelled','expired')"

DRAW_STATUS = "SELECT status FROM event_draws WHERE option_id = $1"

PAYING_COUNT = "SELECT count(*)::int AS paying FROM event_registrations WHERE option_id = $1 AND status IN ('held','offered')"

CLEAR_SEEDS = "UPDATE event_registrations SET seed = NULL WHERE option_id = $1"

UPSERT_DRAW = (
    "INSERT INTO event_draws (option_id, format, seeding, size) VALUES ($1, $2, $3, $4)\n"
    "     ON CONFLICT (option_id) DO UPDATE SET format = $2, seeding = $3, size = $4, generated_at = now()"
)

EXPIRE_WAITLIST = (
    "UPDATE event_registrations SET status = 'expired', offer_expires_at = NULL, updated_at = now() WHERE option_id = $1"
    " AND (status IN ('waitlisted','offered') OR (status = 'invited' AND waitlisted_at IS NOT NULL))"
)

DRAW_FORMAT = "SELECT status, format FROM event_draws WHERE option_id = $1"

DRAW_MANUAL = "UPDATE event_draws SET seeding = 'manual', generated_at = now() WHERE option_id = $1"

PUBLISH_DRAW = "UPDATE event_draws SET status = 'published', published_at = now() WHERE option_id = $1 AND status = 'draft' RETURNING option_id"

DRAW_PEOPLE = "SELECT DISTINCT booked_by_user_id AS \"userId\" FROM event_registrations WHERE option_id = $1 AND status = 'confirmed'"

DRAW_GET = "SELECT format, status FROM event_draws WHERE option_id = $1"

DRAW_JUNIORS = "SELECT r.id FROM event_registrations r JOIN players p ON p.id = r.player_id WHERE r.option_id = $1 AND p.guardian_user_id IS NOT NULL"

DRAW_MATCHES = f"SELECT {MATCH_COLUMNS} FROM event_matches WHERE option_id = $1 ORDER BY round, position"

MATCH_BY_ID = f"SELECT {MATCH_COLUMNS} FROM event_matches WHERE id = $1"

DRAW_PUBLISHED = "SELECT 1 FROM event_draws WHERE option_id = $1 AND status = 'published'"

BOOKERS_OF = (
    'SELECT DISTINCT r.booked_by_user_id AS "userId", r.player_name AS whose, (p.user_id IS NOT DISTINCT FROM r.booked_by_user_id) AS you\n'
    "     FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id WHERE r.id = ANY($1)"
)

SCHEDULE_MATCH = "UPDATE event_matches SET starts_at = $2, court_label = $3, status = CASE WHEN status = 'completed' THEN status WHEN $2::timestamptz IS NULL THEN 'pending' ELSE 'scheduled' END, updated_at = now() WHERE id = $1"

RECORD_RESULT = "UPDATE event_matches SET status = 'completed', outcome = $2, winner = $3, sets = $4, match_tiebreak = $5, updated_by_user_id = $6, updated_at = now() WHERE id = $1"


def clear_next_entry(slot: str) -> str:
    return f"UPDATE event_matches SET entry_{slot} = NULL WHERE id = $1"


CLEAR_RESULT = "UPDATE event_matches SET status = CASE WHEN starts_at IS NULL THEN 'pending' ELSE 'scheduled' END, outcome = NULL, winner = NULL, sets = NULL, match_tiebreak = NULL, updated_at = now() WHERE id = $1"

WALKOVER_MATCHES = f"SELECT {MATCH_COLUMNS} FROM event_matches WHERE status <> 'completed' AND (entry_a LIKE '%' || $1 || '%' OR entry_b LIKE '%' || $1 || '%') ORDER BY round, id"

WALKOVER_SET = "UPDATE event_matches SET status = 'completed', outcome = 'walkover', winner = $2, updated_at = now() WHERE id = $1"

NEXT_MATCH = (
    "SELECT m.id FROM event_matches m JOIN event_draws dr ON dr.option_id = m.option_id AND dr.status = 'published'\n"
    "     WHERE m.option_id = $2 AND m.status <> 'completed' AND (m.entry_a LIKE '%' || $1 || '%' OR m.entry_b LIKE '%' || $1 || '%')\n"
    "     ORDER BY m.round, m.starts_at NULLS LAST, m.id LIMIT 1"
)

OWN_REGISTRATIONS = """
SELECT r.id FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id
WHERE r.option_id = $1 AND (r.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)"""
