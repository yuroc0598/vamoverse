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
        " AND bk.status NOT IN ('held','invited','expired','declined','requested','withdrawn','superseded'))"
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


def _blocked_gone_sql() -> str:
    contact = "(u.id, p.guardian_user_id)"
    return f"""AND NOT (
         (EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = $1 AND pb.user_id IN {contact})
          OR EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = (SELECT user_id FROM providers WHERE id = $1) AND ub.blocked_user_id IN {contact})
            OR (ub.blocker_user_id IN {contact} AND ub.blocked_user_id = (SELECT user_id FROM providers WHERE id = $1))))
         AND NOT ((EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id
            WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND s.starts_at > $6::timestamptz AND s.status = 'scheduled' AND b.status = 'confirmed')
          OR EXISTS (SELECT 1 FROM event_registrations r JOIN events e ON e.id = r.event_id
            WHERE r.player_id = p.id AND r.provider_id = c.provider_id AND e.status = 'published' AND r.status = 'confirmed' AND e.kind = 'camp'
            AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') > $6::timestamptz)
          OR EXISTS (SELECT 1 FROM event_registrations r JOIN events e ON e.id = r.event_id
            WHERE r.player_id = p.id AND r.provider_id = c.provider_id AND e.status = 'published' AND r.status = 'confirmed' AND e.kind <> 'camp'
            AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') > $6::timestamptz))
          OR ((SELECT COALESCE(sum({_UNCLAIMED_BOOKING_SQL}), 0) FROM bookings b JOIN sessions s ON s.id = b.session_id
            WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND {COACH_OWED_SQL})
           + (SELECT COALESCE(sum({_UNCLAIMED_REG_SQL}), 0) FROM event_registrations r
            WHERE r.player_id = p.id AND r.provider_id = c.provider_id AND {REG_OWED_SQL}) > 0)))"""


CLIENT_PAGE_IDS_SQL = (
    'SELECT p.id AS "playerId"'
    " FROM clients c JOIN players p ON p.id = c.player_id JOIN users u ON u.id = COALESCE(p.user_id, p.guardian_user_id)"
    " WHERE c.provider_id = $1 AND ($2 OR (c.status = 'active' AND p.removed_at IS NULL)) AND ($4::text[] IS NULL OR p.id = ANY($4))"
    f" AND (NOT $5::boolean OR {_LIST_BOOKED_SQL})"
    " AND ($3::text IS NULL OR p.display_name ILIKE '%' || $3 || '%' OR u.display_name ILIKE '%' || $3 || '%' OR u.username ILIKE ltrim($3, '@') || '%')"
    + _blocked_gone_sql()
    + " ORDER BY p.display_name, p.id"
)


LIST_CLIENTS_SQL = (
    "WITH bl AS ("
    " SELECT b.player_id AS pid,"
    " count(*) FILTER (WHERE s.starts_at > $6::timestamptz AND s.status = 'scheduled' AND b.status = 'confirmed')::int AS upcoming_lessons,"
    " max(s.starts_at) FILTER (WHERE b.status = 'attended') AS last_session,"
    " max(s.starts_at) FILTER (WHERE b.status IN ('confirmed','attended') AND s.status = 'scheduled' AND s.starts_at <= $6::timestamptz) AS last_ended,"
    " min(s.starts_at) FILTER (WHERE b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > $6::timestamptz) AS next_lesson,"
    f" COALESCE(sum({_UNCLAIMED_BOOKING_SQL}) FILTER (WHERE {COACH_OWED_SQL}), 0)::int AS owed_b"
    " FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.provider_id = $1 GROUP BY b.player_id),"
    " rg AS ("
    " SELECT r.player_id AS pid,"
    f" COALESCE(sum({_UNCLAIMED_REG_SQL}) FILTER (WHERE {REG_OWED_SQL}), 0)::int AS owed_r"
    " FROM event_registrations r WHERE r.provider_id = $1 GROUP BY r.player_id),"
    " rgd AS ("
    " SELECT r.player_id AS pid,"
    " count(DISTINCT r.id) FILTER (WHERE e.kind = 'camp' AND d.status = 'scheduled' AND d.ends_at > $6::timestamptz)::int AS upcoming_camps,"
    " count(DISTINCT r.id) FILTER (WHERE e.kind <> 'camp' AND d.status = 'scheduled' AND d.ends_at > $6::timestamptz)::int AS upcoming_tournaments"
    " FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_days d ON d.event_id = e.id"
    " WHERE r.provider_id = $1 AND e.status = 'published' AND r.status = 'confirmed' GROUP BY r.player_id),"
    " rgn AS ("
    " SELECT r.player_id AS pid, min(d.starts_at) FILTER (WHERE d.status = 'scheduled' AND d.starts_at > $6::timestamptz) AS next_camp"
    " FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options eo ON eo.id = r.option_id"
    f" JOIN event_days d ON d.id = ANY({_LIST_REG_DAYS_SQL})"
    " WHERE r.provider_id = $1 AND r.status = 'confirmed' AND e.kind = 'camp' AND e.status = 'published' GROUP BY r.player_id)"
    'SELECT p.id AS "playerId", p.display_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior,'
    ' p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier,'
    f' {_LIST_PHOTO_SQL} AS "photoUrl",'
    " CASE WHEN COALESCE(p.birth_year, date_part('year', p.birth_date)::int) IS NOT NULL THEN date_part('year', $6)::int - COALESCE(p.birth_year, date_part('year', p.birth_date)::int) END AS age,"
    ' u.id AS "contactUserId", u.display_name AS "contactName", u.username AS "contactUsername", u.city AS area,'
    f" {_LIST_ROLE_SQL},"
    " CASE WHEN p.removed_at IS NULL THEN c.status ELSE 'archived' END AS status, c.source, c.notes,"
    ' COALESCE(bl.upcoming_lessons, 0) AS "upcomingLessons",'
    ' COALESCE(rgd.upcoming_camps, 0) AS "upcomingCamps",'
    ' COALESCE(rgd.upcoming_tournaments, 0) AS "upcomingTournaments",'
    ' bl.last_session AS "lastSessionAt",'
    ' bl.last_ended AS "lastEndedAt",'
    " CASE WHEN bl.next_lesson IS NULL THEN rgn.next_camp WHEN rgn.next_camp IS NULL THEN bl.next_lesson"
    ' ELSE LEAST(bl.next_lesson, rgn.next_camp) END AS "nextSessionAt",'
    ' COALESCE(bl.owed_b, 0) + COALESCE(rg.owed_r, 0) AS "owedCents"'
    " FROM clients c JOIN players p ON p.id = c.player_id JOIN users u ON u.id = COALESCE(p.user_id, p.guardian_user_id)"
    " LEFT JOIN bl ON bl.pid = p.id LEFT JOIN rg ON rg.pid = p.id LEFT JOIN rgd ON rgd.pid = p.id LEFT JOIN rgn ON rgn.pid = p.id"
    " WHERE c.provider_id = $1 AND ($2 OR (c.status = 'active' AND p.removed_at IS NULL)) AND ($4::text[] IS NULL OR p.id = ANY($4))"
    f" AND (NOT $5::boolean OR {_LIST_BOOKED_SQL})"
    " AND ($3::text IS NULL OR p.display_name ILIKE '%' || $3 || '%' OR u.display_name ILIKE '%' || $3 || '%' OR u.username ILIKE ltrim($3, '@') || '%')"
    + _blocked_gone_sql()
    + " ORDER BY p.display_name, p.id"
)


MEMBER_CHATS_SQL = """SELECT c.id AS "threadId", c.title, c.kind FROM conversations c
     JOIN conversation_members m ON m.conversation_id = c.id
   WHERE c.kind = 'adult_group' AND c.creator_user_id = $1 AND c.archived_at IS NULL
     AND m.user_id = $2 AND m.left_at IS NULL ORDER BY c.title, c.id"""

ADDABLE_CHATS_SQL = """SELECT c.id AS "threadId", c.title FROM conversations c
   WHERE c.kind = 'adult_group' AND c.creator_user_id = $1 AND c.archived_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.id AND m.user_id = $2 AND m.left_at IS NULL)
   ORDER BY c.title, c.id"""

CLIENT_MEMBERSHIP_SQL = (
    'SELECT DISTINCT b.player_id AS "playerId", o.id AS "offeringId", o.title'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id"
    " WHERE b.provider_id = $1 AND b.player_id = ANY($2) AND b.status = 'confirmed'"
    " AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz AND o.kind IN ('group', 'semi_private')"
    " ORDER BY b.player_id, o.title, o.id"
)

STUDENT_AGE_SQL = 'SELECT p.birth_date AS "birthDate", p.birth_year AS "birthYear" FROM players p WHERE p.id = $1'

CLIENT_KINDS_SQL = (
    'SELECT b.player_id AS "playerId", o.kind FROM bookings b JOIN offerings o ON o.id = b.offering_id'
    " WHERE b.provider_id = $1 AND b.player_id = ANY($2) AND b.status NOT IN ('cancelled','declined','expired','withdrawn','superseded')"
    " UNION"
    " SELECT r.player_id AS \"playerId\", 'camp' FROM event_registrations r JOIN events e ON e.id = r.event_id"
    " WHERE r.provider_id = $1 AND r.player_id = ANY($2) AND e.kind = 'camp' AND r.status NOT IN ('cancelled','declined','expired')"
)


_SCOPED_UNPAID_SQL = re.sub(r"\bnow\(\)", "COALESCE($3::timestamptz, now())", UPCOMING_UNPAID_SQL, flags=re.IGNORECASE)

STUDENT_LESSONS_SQL = (
    'SELECT s.id AS "sessionId", b.id AS "bookingId", o.id AS "offeringId", o.kind, o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt",'
    ' o.timezone, b.status, o.repeat_weekdays AS weekdays, b.payment_status AS "paymentStatus", b.pay_method AS "payMethod",'
    ' b.price_cents AS "priceCents", b.card_timing AS "cardTiming", COALESCE(b.cancel_window_hours, pr.cancel_window_hours) AS "windowHours",'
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
    "SELECT e.id AS \"eventId\", r.id AS \"registrationId\", CASE WHEN e.kind = 'match' THEN e.title || ' · ' || o.label ELSE e.title END AS title, e.kind AS kind,"
    f" COALESCE((SELECT min(date)::text FROM event_days d WHERE d.id = ANY({_CAMPS_REG_DAYS_SQL}) AND d.status = 'scheduled'),"
    f' (SELECT min(date)::text FROM event_days d WHERE d.id = ANY({_CAMPS_REG_DAYS_SQL}))) AS "startDate",'
    f" COALESCE((SELECT max(date)::text FROM event_days d WHERE d.id = ANY({_CAMPS_REG_DAYS_SQL}) AND d.status = 'scheduled'),"
    f' (SELECT max(date)::text FROM event_days d WHERE d.id = ANY({_CAMPS_REG_DAYS_SQL}))) AS "endDate",'
    f" (SELECT max(date)::text FROM event_days d WHERE d.id = ANY({_CAMPS_REG_DAYS_SQL}) AND d.status = 'scheduled') AS \"schedEndDate\","
    ' e.timezone, e.status AS "eventStatus", r.status'
    " FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id"
    f" WHERE r.player_id = $1 AND r.provider_id = $2 AND r.status IN {REG_OPEN_SQL} ORDER BY 4, e.id"
)


STUDENT_CAMP_DAYS_SQL = (
    'SELECT d.id AS "dayId", e.id AS "eventId", e.title, e.kind, d.starts_at AS "startsAt", d.ends_at AS "endsAt", e.timezone, r.status'
    " FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id"
    f" JOIN event_days d ON d.id = ANY({_CAMPS_REG_DAYS_SQL})"
    " WHERE r.player_id = $1 AND r.provider_id = $2 AND r.status IN ('held','confirmed') AND e.status <> 'cancelled'"
    " AND d.status = 'scheduled' AND d.starts_at > $3::timestamptz ORDER BY d.starts_at, d.id LIMIT 60"
)


PLAYER_FAMILY_SQL = 'SELECT user_id AS "userId", guardian_user_id AS "guardianId" FROM players WHERE id = $1'


FAMILY_BOOKING_IDS_SQL = "SELECT id FROM bookings WHERE provider_id = $1 AND booked_by_user_id = ANY($2)"


FAMILY_REGISTRATION_IDS_SQL = "SELECT id FROM event_registrations WHERE provider_id = $1 AND booked_by_user_id = ANY($2)"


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
    " AND ($3 = 'join' OR NOT EXISTS (SELECT 1 FROM session_phone_invites w WHERE w.invite_id = i.id AND w.delivered_at IS NULL))"
    " RETURNING i.id"
)

PHONE_INVITES_WAITING_SQL = (
    "SELECT 1 FROM offering_phone_invites WHERE invite_id = ANY($1::text[]) AND delivered_at IS NULL"
    " UNION ALL SELECT 1 FROM session_phone_invites WHERE invite_id = ANY($1::text[]) AND delivered_at IS NULL"
)

FIND_PROVIDER_SQL = 'SELECT pr.id, u.display_name AS "displayName" FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.invite_code = $1'

CLIENT_STATUS_SQL = "SELECT status FROM clients WHERE provider_id = $1 AND player_id = $2"

LEAVE_CREW_SQL = "DELETE FROM clients c USING players p WHERE c.provider_id = $1 AND p.id = c.player_id AND (p.user_id = $2 OR p.guardian_user_id = $2)"

LIST_MY_COACHES_SQL = (
    'SELECT DISTINCT pr.id AS "providerId", pr.slug, u.display_name AS name, u.avatar_url AS "photoUrl", pr.headline,'
    ' pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting"'
    " FROM clients c JOIN players p ON p.id = c.player_id JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id"
    " WHERE c.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $1 OR p.guardian_user_id = $1)"
    " AND NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = pr.id AND pb.user_id = $1)"
    " AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = pr.user_id AND ub.blocked_user_id = $1)"
    " OR (ub.blocker_user_id = $1 AND ub.blocked_user_id = pr.user_id)) ORDER BY name, pr.id"
)

DIRECT_THREAD_OF = "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct' LIMIT 1"

JUNIOR_IDS_OF = "SELECT id FROM players WHERE id = ANY($1) AND guardian_user_id = $2 AND removed_at IS NULL"

IS_CLIENT_OF_SQL = "SELECT 1 FROM clients c JOIN players p ON p.id = c.player_id WHERE c.provider_id = $1 AND c.player_id = $2 AND p.removed_at IS NULL"

IS_CLIENT_USER_SQL = (
    "SELECT 1 FROM clients c JOIN players p ON p.id = c.player_id"
    " WHERE c.provider_id = $1 AND c.status = 'active' AND p.removed_at IS NULL AND (p.user_id = $2 OR p.guardian_user_id = $2)"
)
