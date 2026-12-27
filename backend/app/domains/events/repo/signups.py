from app.domains.accounts.repo import players as players_repo
from app.domains.events.repo import coverage as coverage_repo
from app.domains.events.repo import events as events_repo
from app.domains.events.repo import registration_records as records_repo
from app.domains.events.repo import views as views_repo
from app.domains.payments.repo import direct as direct_repo
from app.domains.payments.repo import refunds_due as refunds_repo

LAST_ENDS_SQL = "COALESCE((SELECT max(ends_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled'), (SELECT max(ends_at) FROM event_days d WHERE d.event_id = e.id))"

OWED_REMINDER_SELECT = f"""
  SELECT r.id AS "registrationId", e.kind AS "eventKind", r.order_id AS "orderId", r.sent_at AS "sentAt", r.booked_by_user_id AS "bookedByUserId", r.player_name AS "playerName", e.title, e.timezone, u.display_name AS organizer,
    (SELECT min(starts_at) FROM event_days d WHERE d.event_id = e.id) AS "firstStartsAt",
    {LAST_ENDS_SQL} AS "lastEndsAt",
    COALESCE(r.balance_due_cents, r.price_cents) AS "amountCents", (pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AND 'card' = ANY(e.pay_methods)) AS "canPayByCard",
    bu.display_name AS "payerName",
    (SELECT max(sent_at) FROM payment_reminders p WHERE p.registration_id = r.id AND NOT p.skipped) AS "lastRemindedAt",
    (SELECT max(sent_at) FROM payment_reminders p WHERE p.registration_id = r.id AND p.kind = 'manual' AND NOT p.skipped) AS "lastManualAt"
  FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN providers pr ON pr.id = r.provider_id JOIN users u ON u.id = pr.user_id JOIN users bu ON bu.id = r.booked_by_user_id"""


OWED_SQL = events_repo.REG_OWED_SQL


ROSTER_SPOTS_SQL = (
    f"SELECT count(*) FILTER (WHERE r.status IN {events_repo.REG_SEAT_SQL})::int AS taken, "
    "count(*) FILTER (WHERE r.status = 'invited')::int AS invited, "
    "count(*) FILTER (WHERE r.status = 'waitlisted')::int AS waitlist "
    "FROM event_registrations r WHERE r.event_id = $1 AND ($2::text IS NULL OR r.option_id = $2) AND r.status <> 'expired'"
)


OPTION_CAPACITY_SQL = "SELECT capacity FROM event_options WHERE id = $1"


OPTION_COUNT_SQL = "SELECT count(*)::int AS n FROM event_options WHERE event_id = $1"


LIST_REGISTRATIONS_SQL = (
    'SELECT r.id AS "registrationId", r.player_id AS "playerId", r.player_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior, '
    'p.birth_date AS "birthDate", p.birth_year AS "birthYear", p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, '
    'p.utr_profile_id AS "utrProfileId", p.tier, r.photo_consent AS "photoConsent", u.display_name AS "bookerName", r.option_id AS "optionId", '
    'o.label AS "optionLabel", r.status, r.pay_method AS "payMethod", r.payment_status AS "paymentStatus", r.price_cents AS "priceCents", '
    f'r.balance_due_cents AS "balanceDueCents", {direct_repo.claim_columns("r")}, r.paid_external_cents AS "paidExternalCents", {direct_repo.in_hand_sql("r")}, '
    'r.refund_full_days_before AS "refundFullDaysBefore", r.refund_late_pct AS "refundLatePct", '
    f'{records_repo.FEE_LEFT_SQL} AS "feeLeftCents", {records_repo.KEPT_FEE_SQL}, {refunds_repo.refund_sums_sql("registration_id", "r.id")}, '
    "(SELECT COALESCE(sum(p.amount_cents - p.refund_requested_cents), 0) FROM payments p "
    "WHERE p.registration_id = r.id AND p.status IN ('succeeded','partially_refunded','refunded'))::int AS \"paidCents\", "
    '(SELECT max(pr.sent_at) FROM payment_reminders pr WHERE pr.registration_id = r.id AND NOT pr.skipped) AS "lastRemindedAt", '
    "(SELECT max(pr.sent_at) FROM payment_reminders pr WHERE pr.registration_id = r.id AND pr.kind = 'manual' AND NOT pr.skipped) AS \"lastManualAt\", "
    'w.version AS "waiverVersion", r.waiver_agreed_at AS "waiverAgreedAt", r.waiver_signature_name AS "waiverName", '
    'r.waitlisted_at AS "waitlistedAt", r.created_at AS "createdAt", r.partner_registration_id AS "partnerRegistrationId", '
    'pr.player_name AS "partnerName", r.looking_for_partner AS "lookingForPartner", r.seed, '
    f'CASE WHEN r.photo_consent THEN {players_repo.coach_photo_part_sql("$3", "p")} END AS "photoUrl", '
    f'CASE WHEN pr.photo_consent THEN {players_repo.coach_photo_part_sql("$3", "pp")} END AS "partnerPhotoUrl", '
    'o.format, EXISTS (SELECT 1 FROM event_draws dr WHERE dr.option_id = r.option_id) AS "drawMade", '
    '(SELECT COALESCE(sum(p.refund_requested_cents + p.fee_refund_requested_cents), 0) FROM payments p WHERE p.registration_id = r.id)::int AS "cardBackCents", '
    '(SELECT COALESCE(sum(p.fee_refund_requested_cents), 0) FROM payments p WHERE p.registration_id = r.id)::int AS "cardFeeBackCents", '
    "(SELECT mo.label FROM event_registration_changes c JOIN event_registrations n ON n.id = c.after->>'registrationId' JOIN event_options mo ON mo.id = n.option_id "
    "WHERE c.registration_id = r.id AND c.kind = 'move' ORDER BY c.at DESC, c.id DESC LIMIT 1) AS \"movedToLabel\", "
    'r.day_ids AS "dayIds", r.offer_expires_at AS "offerUntil" '
    "FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id "
    "LEFT JOIN event_registrations pr ON pr.id = r.partner_registration_id LEFT JOIN players pp ON pp.id = pr.player_id "
    "JOIN users u ON u.id = r.booked_by_user_id LEFT JOIN event_waivers w ON w.id = r.waiver_id "
    "WHERE r.event_id = $1 AND ($2::text IS NULL OR r.option_id = $2) AND r.status NOT IN ('expired') "
    "AND ($4::text IS NULL OR ($4 = ANY("
    f"{coverage_repo.reg_days_sql('r', 'o')}) AND (r.status IN ('confirmed','waitlisted','offered') OR {coverage_repo.opened_spot_sql()}))) "
    "ORDER BY CASE r.status WHEN 'confirmed' THEN 0 WHEN 'held' THEN 1 WHEN 'offered' THEN 1 WHEN 'invited' THEN 1 WHEN 'waitlisted' THEN 2 ELSE 3 END, "
    "r.waitlisted_at NULLS FIRST, r.created_at, r.id"
)


ATTENDANCE_MARKS_SQL = (
    'SELECT a.registration_id AS "registrationId", a.event_day_id AS "dayId", a.status FROM event_attendance a '
    "JOIN event_registrations r ON r.id = a.registration_id WHERE r.event_id = $1"
)


HELD_UNTILS_SQL = "SELECT id, hold_expires_at AS until FROM event_registrations WHERE id = ANY($1) AND status = 'held' AND hold_expires_at > $2::timestamptz"

REGISTRATION_BOOKERS_SQL = "SELECT id, booked_by_user_id AS booker FROM event_registrations WHERE id = ANY($1)"

BLOCKED_BOOKERS_SQL = (
    "SELECT DISTINCT r.booked_by_user_id AS id FROM event_registrations r WHERE r.event_id = $1"
    " AND (EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = $2 AND ub.blocked_user_id = r.booked_by_user_id)"
    " OR (ub.blocker_user_id = r.booked_by_user_id AND ub.blocked_user_id = $2))"
    " OR EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = $3 AND pb.user_id = r.booked_by_user_id))"
)


ATTENDANCE_FOR_SQL = (
    'SELECT r.id AS "registrationId", r.player_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior, NOT r.photo_consent AS "noPhotos", '
    f'CASE WHEN r.photo_consent THEN {players_repo.coach_photo_part_sql("$3", "p")} END AS "photoUrl", a.status '
    "FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id "
    "LEFT JOIN event_attendance a ON a.registration_id = r.id AND a.event_day_id = $2 "
    f"WHERE r.event_id = $1 AND $2 = ANY({coverage_repo.reg_days_sql('r', 'o')}) AND r.status = 'confirmed' ORDER BY r.player_name, r.id"
)


CLEAR_ATTENDANCE_SQL = "DELETE FROM event_attendance WHERE registration_id = $1 AND event_day_id = $2"


MARK_ATTENDANCE_SQL = (
    "INSERT INTO event_attendance (registration_id, event_day_id, status, marked_by_user_id) VALUES ($1, $2, $3, $4) "
    "ON CONFLICT (registration_id, event_day_id) DO UPDATE SET status = $3, marked_by_user_id = $4, marked_at = now()"
)


MANAGED_PLAYER_SQL = "SELECT 1 FROM players WHERE id = $1 AND (user_id = $2 OR guardian_user_id = $2)"


HOST_ROW_SQL = "SELECT 1 FROM event_hosts WHERE event_id = $1 AND user_id = $2 AND status = 'accepted'"

WAITLIST_ORDER_SQL = "SELECT id FROM event_registrations WHERE option_id = $1 AND status = 'waitlisted' ORDER BY waitlisted_at NULLS FIRST, created_at, id"


MY_REGISTRATIONS_SQL = (
    f"SELECT {views_repo.registration_columns()}, "
    '(SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = r.event_id) AS "lastEndsAt", '
    f"(SELECT min(d.starts_at) FROM event_days d WHERE d.id = ANY({coverage_repo.reg_days_sql('r', 'o')}) AND d.status = 'scheduled') AS \"firstStartsAt\", "
    '(SELECT e.timezone FROM events e WHERE e.id = r.event_id) AS "timezone" '
    f"{views_repo.REGISTRATION_FROM} LEFT JOIN players p ON p.id = r.player_id "
    "WHERE (r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND r.status <> 'expired' "
    "ORDER BY r.created_at DESC, r.id DESC LIMIT 100"
)


EVENT_REGISTRATIONS_SELECT_SQL = (
    f'SELECT {views_repo.registration_columns()}, r.day_ids AS "ownDayIds", {coverage_repo.LET_IN_LATE_SQL} AS "letInLate" {views_repo.REGISTRATION_FROM} LEFT JOIN players p ON p.id = r.player_id '
    "WHERE r.event_id = $1 AND (r.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2) ORDER BY r.created_at, r.id"
)


LAST_PHOTO_CONSENT_SQL = "SELECT photo_consent AS consent FROM event_registrations WHERE player_id = $1 ORDER BY created_at DESC LIMIT 1"


REGISTRATION_ORDER_ID_SQL = 'SELECT order_id AS "orderId" FROM event_registrations WHERE id = $1'


PENDING_PAYMENT_SQL = "SELECT 1 FROM payments WHERE registration_id = $1 AND status = 'pending' AND mode = 'checkout'"


REFUNDED_SUM_SQL = "SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS n FROM payments WHERE registration_id = $1"


ORDER_PAID_SUM_SQL = (
    "SELECT COALESCE(sum(p.amount_cents + p.processing_fee_cents), 0)::int AS n,"
    " COALESCE(sum(p.processing_fee_cents), 0)::int AS fee FROM payments p "
    "JOIN event_registrations r ON r.id = p.registration_id "
    "WHERE r.order_id = $1 AND p.status IN ('succeeded','partially_refunded','refunded','disputed')"
)


ORDER_REFUNDED_SUM_SQL = (
    "SELECT COALESCE(sum(p.refund_requested_cents + p.fee_refund_requested_cents), 0)::int AS n FROM payments p "
    "JOIN event_registrations r ON r.id = p.registration_id WHERE r.order_id = $1"
)


BACK_SUM_SQL = (
    "SELECT COALESCE(sum(refund_requested_cents), 0)::int AS back, COALESCE(sum(fee_refund_requested_cents), 0)::int AS fee_back"
    " FROM payments WHERE registration_id = $1"
)


DOUBLES_PAIR_SQL = (
    'SELECT r.event_id AS "eventId", r.option_id AS "optionId", r.partner_invite_code AS "partnerInviteCode", '
    'r.partner_registration_id AS "partnerRegistrationId", r.status, p.player_name AS "partnerName", r.looking_for_partner AS "lookingForPartner" '
    "FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN event_registrations p ON p.id = r.partner_registration_id "
    "WHERE r.id = $1 AND o.format = 'doubles'"
)


TAKES_CARDS_SQL = "SELECT charges_enabled AND stripe_account_id IS NOT NULL AS ok FROM providers WHERE id = $1"


PAID_SUM_SQL = (
    "SELECT COALESCE(sum(amount_cents + processing_fee_cents), 0)::int AS n,"
    " COALESCE(sum(processing_fee_cents), 0)::int AS fee FROM payments "
    "WHERE registration_id = $1 AND status IN ('succeeded','partially_refunded','refunded','disputed')"
)


HOLD_UNTIL_SQL = "SELECT hold_expires_at AS until FROM event_registrations WHERE id = $1"


SELF_BOOKED_SQL = (
    "SELECT p.user_id IS NOT NULL AND p.user_id = r.booked_by_user_id AS self FROM event_registrations r JOIN players p ON p.id = r.player_id WHERE r.id = $1"
)


PLAYER_PHOTO_SQL = (
    "SELECT ((p.user_id = $2 OR p.guardian_user_id = $2 OR (p.id IS NULL AND r.booked_by_user_id = $2))) AS mine, r.photo_consent AS consent, "
    "COALESCE(p.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = p.user_id)) AS photo "
    "FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id WHERE r.id = $1"
)


HOST_PLAYER_PHOTO_SQL = (
    f"SELECT {players_repo.coach_photo_part_sql('$2', 'p')} AS photo FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id WHERE r.id = $1"
)


PARTNER_PHOTO_SQL = (
    "SELECT ((p.user_id = $2 OR p.guardian_user_id = $2)) AS mine, "
    "COALESCE(pp.avatar_url, (SELECT u2.avatar_url FROM users u2 WHERE u2.id = pp.user_id)) AS photo "
    "FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id "
    "LEFT JOIN event_registrations pr ON pr.id = r.partner_registration_id LEFT JOIN players pp ON pp.id = pr.player_id "
    "WHERE r.id = $1"
)


HOST_PARTNER_PHOTO_SQL = (
    f"SELECT pr.photo_consent AS consent, CASE WHEN pr.photo_consent THEN {players_repo.coach_photo_part_sql('$2', 'pp')} END AS photo "
    "FROM event_registrations r LEFT JOIN event_registrations pr ON pr.id = r.partner_registration_id "
    "LEFT JOIN players pp ON pp.id = pr.player_id WHERE r.id = $1"
)


ORDER_SIBLINGS_SQL = (
    "SELECT s.id FROM event_registrations r JOIN event_registrations s ON s.order_id = r.order_id WHERE r.id = $1 ORDER BY s.order_position, s.created_at, s.id"
)


LIST_OWED_SQL = (
    'SELECT r.id AS "registrationId", r.event_id AS "eventId", r.player_name AS "playerName", e.title AS "eventTitle", e.timezone, '
    f'e.pay_methods AS methods, {direct_repo.claim_columns("r")}, r.pay_method AS "payMethod", r.payment_status AS "paymentStatus", '
    'CASE WHEN pl.guardian_user_id IS NOT NULL THEN ub.display_name END AS "payerName", '
    '(SELECT min(date)::text FROM event_days d WHERE d.event_id = e.id) AS "firstDay", '
    'COALESCE(r.balance_due_cents, r.price_cents) AS "amountCents", '
    '(SELECT max(sent_at) FROM payment_reminders p WHERE p.registration_id = r.id AND NOT p.skipped) AS "lastRemindedAt", '
    "(SELECT max(sent_at) FROM payment_reminders p WHERE p.registration_id = r.id AND p.kind = 'manual' AND NOT p.skipped) AS \"lastManualAt\", "
    '(SELECT count(*) FROM payment_reminders p WHERE p.registration_id = r.id AND NOT p.skipped)::int AS "remindersSent" '
    "FROM event_registrations r JOIN events e ON e.id = r.event_id "
    "LEFT JOIN players pl ON pl.id = r.player_id JOIN users ub ON ub.id = r.booked_by_user_id "
    f'WHERE r.provider_id = $1 AND {OWED_SQL} ORDER BY "firstDay" DESC, r.id DESC LIMIT 100'
)


OWED_CANDIDATE_SQL = f"{OWED_REMINDER_SELECT} WHERE r.id = $1 AND {OWED_SQL}"


OWED_CANDIDATES_SQL = f"{OWED_REMINDER_SELECT} WHERE {OWED_SQL} AND {LAST_ENDS_SQL} < $1::timestamptz AND {LAST_ENDS_SQL} > $1::timestamptz - interval '9 days'"


AUTO_REMINDED_SQL = "SELECT 1 FROM payment_reminders WHERE registration_id = $1 AND kind = 'auto' AND step = $2"


RECENT_MANUAL_SQL = "SELECT 1 FROM payment_reminders WHERE registration_id = $1 AND kind = 'manual' AND sent_at > $2"


INSERT_REMINDER_SQL = "INSERT INTO payment_reminders (id, registration_id, kind, sent_by_user_id) VALUES ($1, $2, 'manual', $3) RETURNING sent_at AS \"sentAt\""


INSERT_AUTO_REMINDER_SQL = (
    "INSERT INTO payment_reminders (id, registration_id, kind, step, skipped) VALUES ($1, $2, 'auto', $3, $4) ON CONFLICT DO NOTHING RETURNING id"
)


STARTING_REMINDERS_SQL = (
    'SELECT r.id, r.booked_by_user_id AS "userId", e.title, r.player_name AS "playerName", d.starts_at AS "startsAt", e.timezone, '
    "COALESCE(c.name, e.location_name) AS location "
    "FROM event_registrations r JOIN events e ON e.id = r.event_id LEFT JOIN courts c ON c.id = e.court_id "
    "JOIN LATERAL (SELECT starts_at FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled' ORDER BY starts_at LIMIT 1) d ON true "
    "WHERE r.status = 'confirmed' AND e.status = 'published' AND d.starts_at > $1::timestamptz AND d.starts_at <= $1::timestamptz + interval '24 hours'"
)


def __getattr__(name: str) -> str:
    if name == "owed_sql":
        return OWED_SQL
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
