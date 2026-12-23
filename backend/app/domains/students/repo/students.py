import re

from app.domains.accounts.repo.players import coach_photo_part_sql
from app.domains.bookings.repo.owed import COACH_OWED_SQL, OWED_AMOUNT_SQL, PLAYER_OWES_SQL, UPCOMING_UNPAID_SQL
from app.domains.bookings.repo.status import OPEN_SQL
from app.domains.events.repo.coverage import reg_days_sql
from app.domains.events.repo.events import REG_OPEN_SQL, REG_OWED_SQL
from app.domains.payments.repo.direct import unclaimed_sql
from app.domains.students.repo.picker_display import picker_guardian_sql, picker_provider_sql, picker_role_sql


def booked(provider: str, player: str) -> str:
    return (
        f"(\n  EXISTS (SELECT 1 FROM bookings bk WHERE bk.provider_id = {provider} AND bk.player_id = {player}"
        " AND bk.status NOT IN ('held','invited','expired','declined','requested'))"
        f"\n  OR EXISTS (SELECT 1 FROM event_registrations er WHERE er.provider_id = {provider} AND er.player_id = {player}"
        " AND er.status NOT IN ('held','expired','declined')))"
    )


def fate_sql(col: str, ref: str) -> str:
    removed = " OR b.removed_by_provider" if col == "booking_id" else ""
    return (
        f"(SELECT COALESCE(sum(p.amount_cents + p.processing_fee_cents), 0) FROM payments p WHERE p.{col} = {ref}"
        " AND p.status IN ('succeeded','partially_refunded','refunded'))::int AS \"cardCents\","
        f" (SELECT COALESCE(sum(p.refund_requested_cents + p.fee_refund_requested_cents), 0) FROM payments p WHERE p.{col} = {ref}"
        ')::int AS "cardBackCents",'
        f" (SELECT COALESCE(sum(d.amount_cents), 0) FROM refunds_due d WHERE d.{col} = {ref} AND d.sent_at IS NULL"
        ')::int AS "openBackCents",'
        f" (SELECT COALESCE(sum(d.amount_cents), 0) FROM refunds_due d WHERE d.{col} = {ref} AND d.sent_at IS NOT NULL"
        ')::int AS "sentBackCents",'
        f" (EXISTS (SELECT 1 FROM refunds_due d WHERE d.{col} = {ref} AND d.reason LIKE 'You removed%'){removed}) AS removed"
    )


_LIST_PHOTO_SQL = coach_photo_part_sql("c.provider_id", "p")
_LIST_ROLE_SQL = picker_role_sql(picker_provider_sql("u.id"), "p.guardian_user_id IS NOT NULL", picker_guardian_sql("u.id"), "'Player'")
_LIST_BOOKED_SQL = booked("c.provider_id", "p.id")
_UNCLAIMED_BOOKING_SQL = unclaimed_sql("b", OWED_AMOUNT_SQL, PLAYER_OWES_SQL)
_UNCLAIMED_REG_SQL = unclaimed_sql("r", "COALESCE(r.balance_due_cents, r.price_cents)")


_LIST_REG_DAYS_SQL = reg_days_sql("r", "eo")


CLIENT_PAGE_IDS_SQL = (
    'SELECT p.id AS "playerId"'
    " FROM clients c JOIN players p ON p.id = c.player_id JOIN users u ON u.id = COALESCE(p.user_id, p.guardian_user_id)"
    " WHERE c.provider_id = $1 AND ($2 OR (c.status = 'active' AND p.removed_at IS NULL)) AND ($4::text[] IS NULL OR p.id = ANY($4))"
    f" AND (NOT $5::boolean OR {_LIST_BOOKED_SQL})"
    " AND ($3::text IS NULL OR p.display_name ILIKE '%' || $3 || '%' OR u.display_name ILIKE '%' || $3 || '%' OR u.username ILIKE ltrim($3, '@') || '%')"
    " ORDER BY p.display_name, p.id"
)


LIST_CLIENTS_SQL = (
    'SELECT p.id AS "playerId", p.display_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior,'
    ' p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier,'
    f' {_LIST_PHOTO_SQL} AS "photoUrl",'
    " CASE WHEN p.birth_date IS NOT NULL THEN date_part('year', age(p.birth_date))::int END AS age,"
    ' u.id AS "contactUserId", u.display_name AS "contactName", u.username AS "contactUsername", u.city AS area,'
    f" {_LIST_ROLE_SQL},"
    " CASE WHEN p.removed_at IS NULL THEN c.status ELSE 'archived' END AS status, c.source, c.notes,"
    " (SELECT count(*) FROM bookings b JOIN sessions s ON s.id = b.session_id"
    " WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND s.starts_at > $6::timestamptz AND s.status = 'scheduled' AND b.status = 'confirmed')::int"
    ' AS "upcomingLessons",'
    " (SELECT count(*) FILTER (WHERE e.kind = 'camp') FROM event_registrations r JOIN events e ON e.id = r.event_id"
    " WHERE r.player_id = p.id AND r.provider_id = c.provider_id AND e.status = 'published' AND r.status = 'confirmed'"
    " AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') > $6::timestamptz)::int"
    ' AS "upcomingCamps",'
    " (SELECT count(*) FILTER (WHERE e.kind <> 'camp') FROM event_registrations r JOIN events e ON e.id = r.event_id"
    " WHERE r.player_id = p.id AND r.provider_id = c.provider_id AND e.status = 'published' AND r.status = 'confirmed'"
    " AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') > $6::timestamptz)::int"
    ' AS "upcomingTournaments",'
    " (SELECT max(s.starts_at) FROM bookings b JOIN sessions s ON s.id = b.session_id"
    " WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND b.status = 'attended') AS \"lastSessionAt\","
    " (SELECT max(s.starts_at) FROM bookings b JOIN sessions s ON s.id = b.session_id"
    " WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND b.status IN ('confirmed','attended') AND s.status = 'scheduled'"
    ' AND s.starts_at <= $6::timestamptz) AS "lastEndedAt",'
    " (SELECT min(at) FROM ("
    " SELECT s.starts_at AS at FROM bookings b JOIN sessions s ON s.id = b.session_id"
    " WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > $6::timestamptz"
    " UNION ALL"
    " SELECT d.starts_at FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options eo ON eo.id = r.option_id"
    f" JOIN event_days d ON d.id = ANY({_LIST_REG_DAYS_SQL})"
    " WHERE r.player_id = p.id AND r.provider_id = c.provider_id AND r.status = 'confirmed' AND e.kind = 'camp' AND e.status = 'published'"
    " AND d.status = 'scheduled' AND d.starts_at > $6::timestamptz) x)"
    ' AS "nextSessionAt",'
    f" (SELECT COALESCE(sum({_UNCLAIMED_BOOKING_SQL}), 0) FROM bookings b JOIN sessions s ON s.id = b.session_id"
    f" WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND {COACH_OWED_SQL})::int"
    f" + (SELECT COALESCE(sum({_UNCLAIMED_REG_SQL}), 0) FROM event_registrations r"
    f' WHERE r.player_id = p.id AND r.provider_id = c.provider_id AND {REG_OWED_SQL})::int AS "owedCents"'
    " FROM clients c JOIN players p ON p.id = c.player_id JOIN users u ON u.id = COALESCE(p.user_id, p.guardian_user_id)"
    " WHERE c.provider_id = $1 AND ($2 OR (c.status = 'active' AND p.removed_at IS NULL)) AND ($4::text[] IS NULL OR p.id = ANY($4))"
    f" AND (NOT $5::boolean OR {_LIST_BOOKED_SQL})"
    " AND ($3::text IS NULL OR p.display_name ILIKE '%' || $3 || '%' OR u.display_name ILIKE '%' || $3 || '%' OR u.username ILIKE ltrim($3, '@') || '%')"
    " ORDER BY p.display_name, p.id"
)


CLIENT_MEMBERSHIP_SQL = (
    'SELECT DISTINCT b.player_id AS "playerId", o.id AS "offeringId", o.title'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id"
    " WHERE b.provider_id = $1 AND b.player_id = ANY($2) AND b.status = 'confirmed'"
    " AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz AND o.kind IN ('group', 'semi_private')"
    " ORDER BY b.player_id, o.title, o.id"
)

CLIENT_KIDS_SQL = (
    "SELECT p.guardian_user_id AS guardian, p.display_name AS name FROM players p"
    " WHERE p.guardian_user_id = ANY($1) AND p.removed_at IS NULL ORDER BY p.guardian_user_id, p.birth_date NULLS LAST, p.display_name, p.id"
)

CLIENT_KINDS_SQL = (
    'SELECT b.player_id AS "playerId", o.kind FROM bookings b JOIN offerings o ON o.id = b.offering_id'
    " WHERE b.provider_id = $1 AND b.player_id = ANY($2) AND b.status NOT IN ('cancelled','declined','expired')"
    " UNION"
    " SELECT r.player_id AS \"playerId\", 'camp' FROM event_registrations r JOIN events e ON e.id = r.event_id"
    " WHERE r.provider_id = $1 AND r.player_id = ANY($2) AND e.kind = 'camp' AND r.status NOT IN ('cancelled','declined','expired')"
)


_SCOPED_UNPAID_SQL = re.sub(r"\bnow\(\)", "COALESCE($3::timestamptz, now())", UPCOMING_UNPAID_SQL, flags=re.IGNORECASE)

STUDENT_LESSONS_SQL = (
    'SELECT s.id AS "sessionId", b.id AS "bookingId", o.id AS "offeringId", o.kind, o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt",'
    ' o.timezone, b.status, o.repeat_weekdays AS weekdays, b.payment_status AS "paymentStatus", b.pay_method AS "payMethod",'
    ' b.price_cents AS "priceCents", b.card_timing AS "cardTiming", pr.cancel_window_hours AS "windowHours",'
    f' CASE WHEN {_SCOPED_UNPAID_SQL} THEN {_UNCLAIMED_BOOKING_SQL} ELSE 0 END AS "unpaidCents"'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id"
    f" WHERE b.player_id = $1 AND b.provider_id = $2 AND s.starts_at > COALESCE($3::timestamptz, now()) AND b.status IN {OPEN_SQL}"
    " ORDER BY s.starts_at, b.id LIMIT 60"
)


STUDENT_GONE_SQL = (
    'SELECT s.id AS "sessionId", b.id AS "bookingId", o.kind, o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone,'
    " (b.removed_by_provider OR s.status = 'cancelled') AS \"byCoach\", u.display_name AS booker"
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN users u ON u.id = b.booked_by_user_id"
    " WHERE b.player_id = $1 AND b.provider_id = $2 AND s.starts_at > $3::timestamptz AND b.status IN ('cancelled','late_cancelled') AND NOT b.invite_withdrawn"
    " AND NOT (s.status = 'cancelled' AND s.series_cancel)"
    f" AND NOT EXISTS (SELECT 1 FROM bookings x WHERE x.session_id = s.id AND x.player_id = b.player_id AND x.status IN {OPEN_SQL})"
    " ORDER BY s.starts_at, s.id LIMIT 20"
)


_CAMPS_REG_DAYS_SQL = reg_days_sql("r", "o")

STUDENT_CAMPS_SQL = (
    'SELECT e.id AS "eventId", r.id AS "registrationId", e.title || \' · \' || o.label AS title,'
    f" (SELECT min(date)::text FROM event_days d WHERE d.id = ANY({_CAMPS_REG_DAYS_SQL}) AND d.status = 'scheduled') AS \"startDate\","
    f" (SELECT max(date)::text FROM event_days d WHERE d.id = ANY({_CAMPS_REG_DAYS_SQL}) AND d.status = 'scheduled') AS \"endDate\", r.status"
    " FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id"
    f" WHERE r.player_id = $1 AND r.provider_id = $2 AND r.status IN {REG_OPEN_SQL} ORDER BY 4, e.id"
)


STUDENT_OWED_LESSONS_SQL = (
    f'SELECT b.id AS "bookingId", o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, {_UNCLAIMED_BOOKING_SQL} AS "amountCents"'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id"
    f" WHERE b.player_id = $1 AND b.provider_id = $2 AND {COACH_OWED_SQL} ORDER BY s.starts_at, s.created_at, s.id"
)


STUDENT_OWED_CAMPS_SQL = (
    'SELECT r.id AS "registrationId", e.title, (SELECT min(date)::text FROM event_days d WHERE d.event_id = e.id) AS "startDate",'
    f' (SELECT max(date)::text FROM event_days d WHERE d.event_id = e.id) AS "endDate", {_UNCLAIMED_REG_SQL} AS "amountCents"'
    f" FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.player_id = $1 AND r.provider_id = $2 AND {REG_OWED_SQL}"
)


STUDENT_PAID_SQL = (
    "SELECT * FROM ("
    ' SELECT b.id AS "bookingId", NULL AS "registrationId", o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone,'
    ' NULL AS "startDate", NULL AS "endDate", b.price_cents AS "amountCents", b.payment_status AS "paymentStatus", b.pay_method AS "payMethod",'
    " COALESCE(b.paid_external_at, (SELECT max(p.created_at) FROM payments p WHERE p.booking_id = b.id AND p.status IN ('succeeded','partially_refunded','refunded')))"
    f' AS "paidAt", b.status, {fate_sql("booking_id", "b.id")}'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id"
    " WHERE b.player_id = $1 AND b.provider_id = $2"
    " AND (b.payment_status IN ('paid','paid_external') OR (b.payment_status IN ('refunded','partially_refunded')"
    " AND b.status IN ('cancelled','late_cancelled','no_show')))"
    " AND (s.starts_at < now() OR b.status IN ('cancelled','late_cancelled'))"
    " UNION ALL"
    " SELECT NULL, r.id, e.title, NULL, NULL, NULL,"
    " (SELECT min(date)::text FROM event_days d WHERE d.event_id = e.id), (SELECT max(date)::text FROM event_days d WHERE d.event_id = e.id),"
    " r.price_cents, r.payment_status, r.pay_method,"
    " COALESCE(r.paid_external_at, (SELECT max(p.created_at) FROM payments p WHERE p.registration_id = r.id AND p.status IN ('succeeded','partially_refunded','refunded'))),"
    f" r.status, {fate_sql('registration_id', 'r.id')}"
    " FROM event_registrations r JOIN events e ON e.id = r.event_id"
    " WHERE r.player_id = $1 AND r.provider_id = $2"
    " AND (r.payment_status IN ('paid','paid_external') OR (r.payment_status IN ('refunded','partially_refunded')"
    " AND r.status IN ('cancelled','withdrawn')))"
    ' ) x WHERE "paidAt" > now() - interval \'90 days\' ORDER BY "paidAt" DESC, "bookingId", "registrationId"'
)


STUDENT_PREPAID_SQL = (
    'SELECT pp.id, pp.kinds, pp.duration_minutes AS "durationMinutes", pp.credits_total AS total, pp.credits_used AS used,'
    ' pp.expires_at AS "expiresAt"'
    " FROM package_purchases pp"
    " WHERE pp.owner_user_id = $1 AND pp.provider_id = $2 AND pp.status = 'active' AND pp.credits_used < pp.credits_total"
    " AND (pp.expires_at IS NULL OR pp.expires_at > $3::timestamptz)"
    " ORDER BY pp.expires_at NULLS LAST, pp.created_at, pp.id LIMIT 20"
)

PROVIDER_TIMEZONE_SQL = "SELECT timezone FROM providers WHERE id = $1"

UPDATE_CLIENT_SQL = (
    "UPDATE clients SET notes = CASE WHEN $3::boolean THEN $4 ELSE notes END, status = COALESCE($5, status)"
    " WHERE provider_id = $1 AND player_id = $2 RETURNING player_id"
)

ADD_CLIENT_SQL = (
    "INSERT INTO clients (provider_id, player_id, source) VALUES ($1, $2, $3)"
    " ON CONFLICT (provider_id, player_id) DO UPDATE SET status = CASE WHEN $3 = 'booking' THEN 'active' ELSE clients.status END"
)

CLAIM_INVITES_SQL = (
    "UPDATE client_invites i SET status = 'joined', joined_player_id = $2, joined_at = now()"
    " FROM players p JOIN users u ON u.id = COALESCE(p.user_id, p.guardian_user_id)"
    " WHERE p.id = $2 AND i.provider_id = $1 AND i.status = 'pending'"
    " AND ((i.email IS NOT NULL AND lower(i.email) = lower(u.email))"
    " OR (i.phone IS NOT NULL AND u.phone_verified_at IS NOT NULL AND i.phone = u.phone))"
    " AND ($3 = 'join' OR NOT EXISTS (SELECT 1 FROM offering_phone_invites w WHERE w.invite_id = i.id AND w.delivered_at IS NULL))"
    " RETURNING i.id"
)

PHONE_INVITES_WAITING_SQL = "SELECT 1 FROM offering_phone_invites WHERE invite_id = ANY($1::text[]) AND delivered_at IS NULL"

FIND_PROVIDER_SQL = 'SELECT pr.id, u.display_name AS "displayName" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.invite_code = $1'

CLIENT_STATUS_SQL = "SELECT status FROM clients WHERE provider_id = $1 AND player_id = $2"

LEAVE_CREW_SQL = "DELETE FROM clients c USING players p WHERE c.provider_id = $1 AND p.id = c.player_id AND (p.user_id = $2 OR p.guardian_user_id = $2)"

LIST_MY_COACHES_SQL = (
    'SELECT DISTINCT pr.id AS "providerId", pr.slug, u.display_name AS name, pr.headline,'
    ' pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting"'
    " FROM clients c JOIN players p ON p.id = c.player_id JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id"
    " WHERE c.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $1 OR p.guardian_user_id = $1) ORDER BY name, pr.id"
)

IS_CLIENT_OF_SQL = "SELECT 1 FROM clients c JOIN players p ON p.id = c.player_id WHERE c.provider_id = $1 AND c.player_id = $2 AND p.removed_at IS NULL"

IS_CLIENT_USER_SQL = (
    "SELECT 1 FROM clients c JOIN players p ON p.id = c.player_id"
    " WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $2 OR p.guardian_user_id = $2)"
)
