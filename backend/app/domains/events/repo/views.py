from app.domains.coaches.repo import setup as setup_repo
from app.domains.events.repo import coverage as coverage_repo
from app.domains.events.repo import events as events_repo
from app.domains.progress.repo import progress as progress_repo
from app.shared import fees as fee_lib

REGISTRATION_FROM = "FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN event_waivers w ON w.id = r.waiver_id"

DIVISION_COLUMNS = """o.format, o.gender, o.age_min AS "divAgeMin", o.age_max AS "divAgeMax", o.level_system AS "divLevelSystem",
  o.level_min AS "divLevelMin", o.level_max AS "divLevelMax", o.level_tiers AS "divLevelTiers", o.require_linked_rating AS "divRequireLinked",
  (SELECT count(*) FROM event_registrations r WHERE r.option_id = o.id AND r.status = 'confirmed')::int AS entries,
  (SELECT count(*) FROM event_registrations r LEFT JOIN event_registrations p ON p.id = r.partner_registration_id AND p.status = 'confirmed'
    WHERE o.format = 'doubles' AND r.option_id = o.id AND r.status = 'confirmed' AND p.id IS NULL)::int AS unpaired,
  (SELECT d.status FROM event_draws d WHERE d.option_id = o.id) AS "drawStatus"
"""


DAY_SEATS_SQL = (
    "(SELECT count(*) FROM event_registrations r JOIN event_options o ON o.id = r.option_id "
    f"WHERE o.event_id = d.event_id AND d.id = ANY({coverage_repo.reg_days_sql('r', 'o')}) AND r.status IN {events_repo.REG_SEAT_SQL})::int"
)


OPTION_SEATS_SQL = f"(SELECT count(*) FROM event_registrations r WHERE r.option_id = o.id AND r.status IN {events_repo.REG_SEAT_SQL})::int"


OPTION_PRICE_SQL = (
    'o.price_cents AS "priceCents", o.early_price_cents AS "earlyPriceCents", o.early_until::text AS "earlyUntil", '
    f'o.capacity, o.day_ids AS "dayIds", {OPTION_SEATS_SQL} AS taken'
)


def registration_columns() -> str:
    return (
        'r.id, r.event_id AS "eventId", r.option_id AS "optionId", o.label AS "optionLabel", r.player_id AS "playerId", '
        'r.player_name AS "playerName", r.status, r.pay_method AS "payMethod", r.price_cents AS "priceCents", '
        f"CASE WHEN r.pay_method = 'card' THEN COALESCE(r.fee_share_cents, {fee_lib.processing_fee_sql('r.price_cents')}) ELSE 0 END AS \"processingFeeCents\", "
        'r.payment_status AS "paymentStatus", r.hold_expires_at AS "holdExpiresAt", r.offer_expires_at AS "offerExpiresAt", '
        'r.waitlisted_at AS "waitlistedAt", w.version AS "waiverVersion", r.photo_consent AS "photoConsent", r.created_at AS "createdAt"'
    )


HOST_ACCESS_SQL = (
    "SELECT role, status FROM event_hosts WHERE event_id = $1 AND user_id = $2 AND status IN ('invited','accepted','pending_host_approval') "
    "ORDER BY status = 'accepted' DESC, id LIMIT 1"
)


def list_hosts_sql(*, accepted_only: bool) -> str:
    states = "('accepted')" if accepted_only else "('invited','accepted','pending_host_approval')"
    return (
        'SELECT h.id AS "hostId", h.user_id AS "userId", u.display_name AS "userName", pr.slug, h.role, h.status, h.invite_email AS email, h.invite_phone AS phone '
        "FROM event_hosts h LEFT JOIN users u ON u.id = h.user_id LEFT JOIN providers pr ON pr.user_id = h.user_id AND pr.listed "
        f"WHERE h.event_id = $1 AND h.status IN {states} ORDER BY h.role = 'creator' DESC, h.invited_at, h.id"
    )


def list_hosts_many_sql(*, accepted_only: bool) -> str:
    states = "('accepted')" if accepted_only else "('invited','accepted','pending_host_approval')"
    return (
        'SELECT h.event_id AS "eventId", h.id AS "hostId", h.user_id AS "userId", u.display_name AS "userName", pr.slug, h.role, h.status, h.invite_email AS email, h.invite_phone AS phone '
        "FROM event_hosts h LEFT JOIN users u ON u.id = h.user_id LEFT JOIN providers pr ON pr.user_id = h.user_id AND pr.listed "
        f"WHERE h.event_id = ANY($1) AND h.status IN {states} ORDER BY h.event_id, h.role = 'creator' DESC, h.invited_at, h.id"
    )


LIST_DAYS_SQL = (
    'SELECT d.id, d.date::text AS date, d.starts_at AS "startsAt", d.ends_at AS "endsAt", d.status, d.cancel_reason AS "cancelReason", '
    "(d.status = 'scheduled' AND d.starts_at > $2::timestamptz) AS \"canCancel\", "
    f"ARRAY(SELECT skill FROM event_day_focus f WHERE f.event_day_id = d.id ORDER BY {progress_repo.SKILL_ORDER_SQL}) AS skills, "
    'd.plan, d.plan_skills AS "planSkills", d.plan_note AS "planNote", '
    'd.moved_by_coach AS "movedByCoach", d.moved_from_start AS "fromStartsAt", d.moved_from_end AS "fromEndsAt", d.moved_from_place AS "fromPlace", '
    f'{DAY_SEATS_SQL} AS "seatsTaken" '
    "FROM event_days d WHERE d.event_id = $1 ORDER BY d.starts_at, d.id"
)


EVENT_TIMEZONE = "SELECT timezone FROM events WHERE id = $1"


LIST_DAYS_MANY_SQL = (
    'SELECT d.event_id AS "eventId", d.id, d.date::text AS date, d.starts_at AS "startsAt", d.ends_at AS "endsAt", d.status, d.cancel_reason AS "cancelReason", '
    "(d.status = 'scheduled' AND d.starts_at > $2::timestamptz) AS \"canCancel\", "
    f"ARRAY(SELECT skill FROM event_day_focus f WHERE f.event_day_id = d.id ORDER BY {progress_repo.SKILL_ORDER_SQL}) AS skills, "
    'd.plan, d.plan_skills AS "planSkills", d.plan_note AS "planNote", '
    f'{DAY_SEATS_SQL} AS "seatsTaken" '
    "FROM event_days d WHERE d.event_id = ANY($1) ORDER BY d.event_id, d.starts_at, d.id"
)


LIST_OPTIONS_SQL = (
    f"SELECT o.id, o.label, {OPTION_PRICE_SQL}, "
    "(SELECT count(*) FROM event_registrations r WHERE r.option_id = o.id AND r.status = 'waitlisted')::int AS waiting, "
    f"{DIVISION_COLUMNS} "
    "FROM event_options o WHERE o.event_id = $1 ORDER BY o.position, o.id"
)


LIST_OPTIONS_MANY_SQL = (
    f'SELECT o.event_id AS "eventId", o.id, o.label, {OPTION_PRICE_SQL}, '
    "(SELECT count(*) FROM event_registrations r WHERE r.option_id = o.id AND r.status = 'waitlisted')::int AS waiting, "
    f"{DIVISION_COLUMNS} "
    "FROM event_options o WHERE o.event_id = ANY($1) ORDER BY o.event_id, o.position, o.id"
)


EVENT_FROM_PRICES_DAYS_SQL = (
    f'SELECT d.event_id AS "eventId", d.id, d.status, {DAY_SEATS_SQL} AS "seatsTaken" FROM event_days d WHERE d.event_id = ANY($1::text[])'
)


EVENT_FROM_PRICES_OPTIONS_SQL = f'SELECT o.event_id AS "eventId", {OPTION_PRICE_SQL} FROM event_options o WHERE o.event_id = ANY($1::text[])'


SIGNUP_COUNT_SQL = (
    "SELECT count(*) FILTER (WHERE status = 'confirmed')::int AS confirmed, count(*) FILTER (WHERE status IN ('held','offered'))::int AS held, "
    "count(*) FILTER (WHERE status = 'waitlisted')::int AS waitlisted, "
    "COALESCE(sum(GREATEST(0, COALESCE(balance_due_cents, price_cents) - CASE WHEN sent_at IS NOT NULL THEN GREATEST(0, sent_cents - sent_back_cents) ELSE 0 END)) "
    "FILTER (WHERE status = 'confirmed' AND payment_status IN ('due','failed')), 0)::int AS owed, "
    f"count(*) FILTER (WHERE status IN {events_repo.REG_OPEN_SQL} OR payment_status IN ('paid','paid_external'))::int AS any "
    "FROM event_registrations WHERE event_id = $1"
)


CURRENT_WAIVER_SQL = 'SELECT id, version, body, created_at AS "createdAt" FROM event_waivers WHERE event_id = $1 ORDER BY version DESC LIMIT 1'


REGISTRATION_SELECT_SQL = f"SELECT {registration_columns()} {REGISTRATION_FROM} WHERE r.id = $1"


def find_listed_sql(*, priced: bool) -> str:
    order = "first_day.starts_at, e.id" if priced else "(SELECT min(starts_at) FROM event_days d WHERE d.event_id = e.id)"
    return (
        'SELECT e.id, e.capacity, e.timezone, e.pricing_mode AS "pricingMode", e.price_per_day_cents AS "pricePerDayCents" '
        "FROM events e JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id "
        "LEFT JOIN courts c ON c.id = e.court_id "
        "CROSS JOIN LATERAL (SELECT min(d.starts_at) AS starts_at FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') first_day "
        "WHERE e.status = 'published' AND e.listed AND "
        f"{setup_repo.bookable_listed_sql('pr')} "
        "AND (e.signup_deadline IS NULL OR e.signup_deadline > COALESCE($9::timestamptz, now())) "
        "AND first_day.starts_at > COALESCE($9::timestamptz, now()) "
        "AND ($1::text IS NULL OR e.kind = $1) "
        "AND ($2::text IS NULL OR pr.home_area ILIKE '%' || $2 || '%' OR c.name ILIKE '%' || $2 || '%' OR c.address ILIKE '%' || $2 || '%' OR e.location_name ILIKE '%' || $2 || '%') "
        "AND ($3::text IS NULL OR e.title ILIKE '%' || $3 || '%' OR u.display_name ILIKE '%' || $3 || '%' OR e.description ILIKE '%' || $3 || '%' "
        "OR c.name ILIKE '%' || $3 || '%' OR c.address ILIKE '%' || $3 || '%' OR e.location_name ILIKE '%' || $3 || '%') "
        "AND ($4::date IS NULL OR EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled' AND d.date BETWEEN $4::date AND $5::date)) "
        "AND ($6::int IS NULL OR (extract(hour FROM first_day.starts_at AT TIME ZONE e.timezone) * 60 "
        " + extract(minute FROM first_day.starts_at AT TIME ZONE e.timezone))::int BETWEEN $6::int AND $7::int) "
        f"ORDER BY {order} LIMIT $8::int"
    )


def __getattr__(name: str) -> str:
    if name == "DAY_SEATS_SQL":
        return DAY_SEATS_SQL
    if name == "OPTION_SEATS_SQL":
        return OPTION_SEATS_SQL
    if name == "OPTION_PRICE_SQL":
        return OPTION_PRICE_SQL
    if name == "REGISTRATION_COLUMNS":
        return registration_columns()
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
