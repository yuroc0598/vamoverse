from app.domains.events.repo.coverage import reg_days_sql

REG_SEAT_SQL = "('held','confirmed','offered','invited')"

REG_OPEN_SQL = "('held','confirmed','waitlisted','offered','invited')"

REG_OWED_SQL = "r.status IN ('confirmed','late_cancelled') AND r.payment_status IN ('due','failed')"

EVENT_COLUMNS = (
    'e.id, e.creator_provider_id AS "creatorProviderId", pr.user_id AS "creatorUserId", u.display_name AS "creatorName",\n'
    '  pr.slug AS "creatorSlug", e.kind, e.status, e.title, e.description, e.audience, e.timezone, e.court_id AS "courtId",\n'
    '  COALESCE(c.name, e.location_name) AS "locationName", c.address AS "locationAddress",\n'
    "  NULLIF(concat_ws(' · ', c.notes, e.location_note), '') AS \"locationNote\", e.pay_methods AS methods, "
    '(pr.charges_enabled AND pr.stripe_account_id IS NOT NULL) AS "takesCards", e.capacity,\n'
    '  e.age_min AS "ageMin", e.age_max AS "ageMax", e.level_system AS "levelSystem", e.level_min AS "levelMin", e.level_max AS "levelMax",\n'
    '  e.level_tiers AS "levelTiers", e.require_linked_rating AS "requireLinkedRating", e.signup_deadline AS "signupDeadline",\n'
    '  e.refund_full_days_before AS "refundFullDaysBefore", e.late_refund_pct AS "lateRefundPct", e.listed, e.cancel_reason AS "cancelReason",\n'
    '  e.published_at AS "publishedAt", e.pricing_mode AS "pricingMode", e.price_per_day_cents AS "pricePerDayCents", e.bring'
)

EVENT_FROM = "FROM events e JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id LEFT JOIN courts c ON c.id = e.court_id"

BUSIEST_SQL = (
    "SELECT COALESCE(max(n), 0)::int AS n FROM (SELECT count(*) AS n FROM event_days d JOIN event_options o ON o.event_id = d.event_id\n"
    f"  JOIN event_registrations r ON r.option_id = o.id AND d.id = ANY({reg_days_sql('r', 'o')}) AND r.status IN {REG_SEAT_SQL} "
    "WHERE d.event_id = $1 AND d.status = 'scheduled' GROUP BY d.id) t"
)


def event_by_id(for_update: bool = False) -> str:
    return f"SELECT {EVENT_COLUMNS} {EVENT_FROM} WHERE e.id = $1{' FOR UPDATE OF e' if for_update else ''}"


EVENTS_BY_IDS = f"SELECT {EVENT_COLUMNS} {EVENT_FROM} WHERE e.id = ANY($1)"

EVENT_SPANS = (
    'SELECT event_id, min(date)::text AS "startDate", max(date)::text AS "endDate", min(starts_at) AS "firstStartsAt", max(ends_at) AS "lastEndsAt",\n'
    "       count(*)::int AS \"dayCount\" FROM event_days WHERE event_id = ANY($1) AND status = 'scheduled' GROUP BY event_id"
)


CAMP_KIND = "SELECT kind FROM events WHERE id = $1"

CAMP_UPCOMING_DAY = "SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled' AND ends_at > $2::timestamptz ORDER BY starts_at LIMIT 1"

CAMP_FIRST_DAY = "SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1"

EVENT_INSERT = (
    "INSERT INTO events (id, creator_provider_id, kind, title, description, audience, timezone, court_id, location_name, location_note,\n"
    "       pay_methods, capacity, age_min, age_max, level_system, level_min, level_max, level_tiers, require_linked_rating, signup_deadline,\n"
    "       refund_full_days_before, late_refund_pct, listed, pricing_mode, price_per_day_cents, bring)\n"
    "     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)"
)

DAY_INSERT = "INSERT INTO event_days (id, event_id, date, starts_at, ends_at) VALUES ($1, $2, $3, $4, $5)"

OPTION_DAYS = "SELECT id, date FROM event_days WHERE event_id = $1 ORDER BY starts_at, id"

OPTION_FORMAT = "SELECT format FROM event_options WHERE id = $1 AND event_id = $2"

OPTION_OPEN = f"SELECT 1 FROM event_registrations WHERE option_id = $1 AND status IN {REG_OPEN_SQL}"

OPTION_UPDATE = (
    "UPDATE event_options SET label = $3, price_cents = $4, early_price_cents = $5, early_until = $6, capacity = $7, day_ids = $8, position = $9,\n"
    "           format = $10, gender = $11, age_min = $12, age_max = $13, level_system = $14, level_min = $15, level_max = $16, level_tiers = $17, require_linked_rating = $18\n"
    "         WHERE id = $1 AND event_id = $2"
)

OPTION_INSERT = (
    "INSERT INTO event_options (id, event_id, label, price_cents, early_price_cents, early_until, capacity, day_ids, position,\n"
    "           format, gender, age_min, age_max, level_system, level_min, level_max, level_tiers, require_linked_rating)\n"
    "         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)"
)

OPTIONS_NOT_KEPT = "SELECT id FROM event_options WHERE event_id = $1 AND NOT (id = ANY($2))"

REG_BY_OPTION = "SELECT 1 FROM event_registrations WHERE option_id = $1"

OPTION_DELETE = "DELETE FROM event_options WHERE id = $1"

HOST_CREATOR_INSERT = (
    "INSERT INTO event_hosts (id, event_id, user_id, role, status, invited_by_user_id, responded_at) VALUES ($1, $2, $3, 'creator', 'accepted', $3, now())"
)

WAIVER_INSERT = "INSERT INTO event_waivers (id, event_id, version, body, created_by_user_id) VALUES ($1, $2, 1, $3, $4)"

SEAT_OPTIONS = "SELECT id, capacity FROM event_options WHERE event_id = $1"

GROUP_LOAD = (
    f"SELECT o.id, o.label, o.capacity, (SELECT count(*) FROM event_registrations r WHERE r.option_id = o.id AND r.status IN {REG_SEAT_SQL})::int AS taken\n"
    "     FROM event_options o WHERE o.event_id = $1 AND o.capacity IS NOT NULL"
)

KEEP_ROWS = (
    "SELECT o.id, o.capacity, ARRAY(SELECT d.date::text FROM event_days d WHERE d.id = ANY(o.day_ids) ORDER BY d.starts_at, d.id) AS dates,\n"
    '       NOT EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = o.event_id AND NOT (d.id = ANY(o.day_ids))) AS "allDays"\n'
    "     FROM event_options o WHERE o.event_id = $1"
)

ONLY_OPTION_IDS = "SELECT id FROM event_options WHERE event_id = $1 ORDER BY position"

ONLY_GROUP_WITHOUT_PRICE = (
    "SELECT 1 AS ok FROM event_options o WHERE o.event_id = $1 HAVING count(*) = 1 AND max(o.price_cents) = 0"
    " AND count(o.early_price_cents) = 0 AND count(o.capacity) = 0"
    " AND max(cardinality(o.day_ids)) = (SELECT count(*) FROM event_days WHERE event_id = $1)"
)

SCHEDULED_DAY_COUNT = "SELECT count(*)::int AS n FROM event_days WHERE event_id = $1 AND status = 'scheduled'"

FALLBACK_OPTIONS = (
    'SELECT id, label, price_cents AS "priceCents", early_price_cents AS "earlyPriceCents", early_until AS "earlyUntil", capacity, NULL::text[] AS dates,\n'
    "       CASE WHEN format IS NULL THEN NULL ELSE jsonb_build_object('format', format, 'gender', gender, 'ageMin', age_min, 'ageMax', age_max,\n"
    "         'level', CASE WHEN level_system IS NULL AND level_tiers IS NULL THEN NULL ELSE jsonb_build_object('system', level_system, 'min', level_min,\n"
    "           'max', level_max, 'tiers', level_tiers, 'requireLinkedRating', require_linked_rating) END) END AS division\n"
    "     FROM event_options WHERE event_id = $1"
)

SIGNED_UP_COUNT = f"SELECT count(*)::int AS n FROM event_registrations WHERE event_id = $1 AND status IN {REG_OPEN_SQL}"

DAYS_DELETE = "DELETE FROM event_days WHERE event_id = $1"

OPT_DAY_IDS = 'SELECT id, day_ids AS "dayIds" FROM event_options WHERE event_id = $1'

COURT_NAME = "SELECT name FROM courts WHERE id = $1"

OPEN_PEOPLE = f'SELECT DISTINCT ON (booked_by_user_id) id, booked_by_user_id AS "userId" FROM event_registrations WHERE event_id = $1 AND status IN {REG_OPEN_SQL} ORDER BY booked_by_user_id, created_at, id'

UPDATE_EVENT = (
    "UPDATE events SET title = $2, description = $3, audience = $4, court_id = $5, location_name = $6, location_note = $7, pay_methods = $8,\n"
    "       capacity = $9, age_min = $10, age_max = $11, level_system = $12, level_min = $13, level_max = $14, level_tiers = $15,\n"
    "       require_linked_rating = $16, signup_deadline = $17, refund_full_days_before = $18, late_refund_pct = $19, listed = $20,\n"
    "       pricing_mode = $21, price_per_day_cents = $22, bring = $23, updated_at = now()\n"
    "     WHERE id = $1"
)

TELL_GONE = (
    f'SELECT DISTINCT ON (r.booked_by_user_id) r.id, r.booked_by_user_id AS "userId", u.display_name AS coach,'
    f' r.provider_id AS "providerId", f.display_name AS family\n'
    f"     FROM event_registrations r JOIN providers pr ON pr.id = r.provider_id JOIN users u ON u.id = pr.user_id"
    f"     JOIN users f ON f.id = r.booked_by_user_id\n"
    f"     WHERE r.event_id = $1 AND r.pay_method = ANY($2) AND r.payment_status IN ('due','failed') AND r.sent_at IS NULL AND r.status IN {REG_OPEN_SQL}\n"
    "     ORDER BY r.booked_by_user_id, r.created_at, r.id"
)

EVENT_SPAN = (
    'SELECT min(date)::text AS "startDate", max(date)::text AS "endDate", min(starts_at) AS "firstStartsAt", max(ends_at) AS "lastEndsAt",\n'
    "       count(*)::int AS \"dayCount\" FROM event_days WHERE event_id = $1 AND status = 'scheduled' HAVING count(*) > 0"
)
