from __future__ import annotations

CHARGE_AFTER_END_HOURS = 2

CARD_AFTER_SQL = "(b.pay_method = 'card' AND b.card_timing = 'after_session')"

CHARGE_AT_SQL = f"s.ends_at + make_interval(hours => {CHARGE_AFTER_END_HOURS})"

OWED_SQL = (
    "b.payment_status IN ('due','failed') AND b.status IN ('confirmed','attended','late_cancelled','no_show') "
    f"AND (b.pay_method IN ('venmo','zelle','cash') OR b.pay_method IS NULL OR b.payment_status = 'failed' OR CASE WHEN {CARD_AFTER_SQL} THEN {CHARGE_AT_SQL} ELSE s.starts_at END < now())"
)

WINDOW_SQL = "(SELECT make_interval(hours => COALESCE(b.cancel_window_hours, pr2.cancel_window_hours)) FROM providers pr2 WHERE pr2.id = b.provider_id)"


def pay_deadline_sql(window: str) -> str:
    return f"CASE WHEN b.pay_method = 'cash' THEN s.starts_at WHEN {CARD_AFTER_SQL} THEN {CHARGE_AT_SQL} ELSE s.starts_at - {window} END"


PAY_OPEN_SQL = f"({pay_deadline_sql(WINDOW_SQL)} <= now() OR b.payment_status = 'failed' OR b.status IN ('late_cancelled','no_show'))"

FEE_BILL_SQL = "(b.status IN ('late_cancelled','no_show') AND b.payment_status IN ('due','failed') AND COALESCE(b.balance_due_cents, 0) > 0)"

COACH_OWED_SQL = f"(({OWED_SQL}) AND {PAY_OPEN_SQL} OR {FEE_BILL_SQL})"

SCHEDULED_CARD_SQL = (
    "(b.pay_method = 'card' AND b.payment_status = 'due' AND b.status IN ('confirmed','attended','late_cancelled','no_show')"
    " AND ((SELECT min(p.charge_at) FROM payments p WHERE p.booking_id = b.id AND p.mode = 'off_session' AND p.status = 'pending') >= now()"
    " OR ((SELECT count(*) FROM payment_methods pm WHERE pm.user_id = b.booked_by_user_id AND pm.is_default) > 0 AND ((b.card_timing = 'after_session'"
    f" AND s.ends_at + make_interval(hours => {CHARGE_AFTER_END_HOURS}) > now()) OR (b.card_timing = 'day_before'"
    " AND s.starts_at - make_interval(hours => COALESCE(b.cancel_window_hours, pr.cancel_window_hours)) >= now())))))"
)

EARLY_COACH_SQL = f"(({OWED_SQL}) AND NOT {PAY_OPEN_SQL} AND (b.pay_method IN ('venmo','zelle','cash') OR b.pay_method IS NULL))"

VOIDED_CHARGE = (
    'SELECT amount_cents AS "amountCents", processing_fee_cents AS "feeCents", charge_at AS "chargeAt" FROM payments'
    " WHERE booking_id = $1 AND purpose = 'booking' AND mode = 'off_session' AND status IN ('pending','failed','canceled') ORDER BY created_at DESC LIMIT 1"
)

ORDER_DATE_DUE = (
    'SELECT price_cents AS "priceCents", fee_share_cents AS "feeShareCents", status FROM bookings'
    " WHERE order_id = $1 AND session_id = $2 AND pay_method = 'card' AND payment_status IN ('due','failed')"
    " AND status IN ('confirmed','attended')"
)

UPCOMING_UNPAID_SQL = (
    f"((({OWED_SQL}) AND NOT {PAY_OPEN_SQL}) "
    "OR (b.payment_status = 'due' AND b.status = 'confirmed' AND b.card_timing = 'day_before' AND s.starts_at > now()) "
    "OR (b.payment_status = 'charging' AND b.status IN ('confirmed','attended')))"
)

PLAYER_OWES_SQL = f"(b.pay_method IN ('venmo','zelle','cash') OR b.pay_method IS NULL OR b.payment_status = 'failed' OR {FEE_BILL_SQL})"

OWED_AMOUNT_SQL = "COALESCE(b.balance_due_cents, b.price_cents)"

EARLY_CARD_SQL = "(b.payment_status = 'due' AND b.card_timing = 'day_before' AND b.status = 'confirmed' AND s.starts_at > now())"

CLAIM_SELECT = (
    'b.sent_method AS "sentMethod", b.sent_at AS "sentAt", b.sent_cents AS "sentCents", '
    'b.sent_back_cents AS "sentBackCents", b.not_received_at AS "notReceivedAt"'
)

OWED_SELECT = (
    'SELECT b.id AS "bookingId", b.session_id AS "sessionId", o.pay_methods AS "acceptedMethods", '
    f"{CLAIM_SELECT}, "
    'b.provider_id AS "providerId", b.booked_by_user_id AS "bookedByUserId", b.player_name AS "playerName", '
    'CASE WHEN pl.guardian_user_id IS NOT NULL THEN ub.display_name END AS "payerName", '
    'o.title AS "sessionTitle", o.kind AS "sessionKind", s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, '
    'u.display_name AS "providerName", '
    f'{OWED_AMOUNT_SQL} AS "amountCents", '
    "(SELECT min(p.charge_at) FROM payments p WHERE p.booking_id = b.id AND p.mode = 'off_session' AND p.status = 'pending') AS \"plannedAt\", "
    '(EXISTS (SELECT 1 FROM payment_methods pm WHERE pm.user_id = b.booked_by_user_id AND pm.is_default)) AS "cardSaved", '
    'b.pay_method AS "payMethod", b.card_timing AS "cardTiming", b.payment_status AS "paymentStatus", b.status, '
    'COALESCE(b.cancel_window_hours, pr.cancel_window_hours) AS "cancelWindowHours", '
    f'{PLAYER_OWES_SQL} AS "playerOwes", '
    f"(({PLAYER_OWES_SQL} OR {EARLY_CARD_SQL}) AND pr.charges_enabled AND pr.stripe_account_id IS NOT NULL AND 'card' = ANY(o.pay_methods)) AS \"canPayByCard\", "
    '(SELECT max(r.sent_at) FROM payment_reminders r WHERE r.booking_id = b.id AND NOT r.skipped) AS "lastRemindedAt", '
    "(SELECT max(r.sent_at) FROM payment_reminders r WHERE r.booking_id = b.id AND r.kind = 'manual' AND NOT r.skipped) AS \"lastManualAt\", "
    '(SELECT count(*) FROM payment_reminders r WHERE r.booking_id = b.id AND NOT r.skipped)::int AS "remindersSent" '
    "FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id "
    "JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id "
    "LEFT JOIN players pl ON pl.id = b.player_id JOIN users ub ON ub.id = b.booked_by_user_id"
)

FAILED_CHARGE_AT = "SELECT charge_failed_at AS at FROM bookings WHERE id = $1"

REMIND_LOCK = "SELECT 1 FROM bookings WHERE id = $1 AND provider_id = $2 FOR UPDATE"

REMIND_EXISTS = "SELECT 1 FROM bookings WHERE id = $1 AND provider_id = $2"

INVITE_REMIND_ROW = (
    'SELECT b.id, b.status, b.booked_by_user_id AS "bookedByUserId", b.player_name AS "playerName",'
    ' b.offer_expires_at AS "offerExpiresAt", b.provider_id AS "providerId", b.session_id AS "sessionId",'
    ' s.status AS "sessionStatus", s.starts_at AS "startsAt", o.timezone, o.title, o.kind AS "sessionKind",'
    ' u.display_name AS "providerName" FROM bookings b JOIN sessions s ON s.id = b.session_id'
    " JOIN offerings o ON o.id = s.offering_id"
    " JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id"
    " WHERE b.id = $1 AND b.provider_id = $2"
)

REMIND_STEP_DONE = "SELECT 1 FROM payment_reminders WHERE booking_id = $1 AND kind = 'auto' AND step = $2"

REMIND_RECENT_MANUAL = "SELECT 1 FROM payment_reminders WHERE booking_id = $1 AND kind = 'manual' AND sent_at > $2"

REMIND_INSERT_MANUAL = "INSERT INTO payment_reminders (id, booking_id, kind, sent_by_user_id) VALUES ($1, $2, 'manual', $3) RETURNING sent_at AS \"sentAt\""

REMIND_INSERT_AUTO = "INSERT INTO payment_reminders (id, booking_id, kind, step, skipped) VALUES ($1, $2, 'auto', $3, $4) ON CONFLICT DO NOTHING RETURNING id"

COACH_OF_BOOKING = (
    'SELECT pr.user_id AS "userId", b.session_id AS "sessionId", b.player_name AS "playerName" '
    "FROM bookings b JOIN providers pr ON pr.id = b.provider_id WHERE b.id = $1"
)


def list_owed_sql() -> str:
    return f"{OWED_SELECT} WHERE b.provider_id = $1 AND {COACH_OWED_SQL} ORDER BY s.starts_at DESC, b.id DESC LIMIT $2"


def list_upcoming_unpaid_sql() -> str:
    return f"{OWED_SELECT} WHERE b.provider_id = $1 AND {UPCOMING_UNPAID_SQL} ORDER BY s.starts_at, b.id LIMIT $2"


def get_owed_sql() -> str:
    return f"{OWED_SELECT} WHERE b.id = $1 AND (({OWED_SQL} AND {PLAYER_OWES_SQL}) OR {EARLY_CARD_SQL} OR {FEE_BILL_SQL})"


def candidates_sql(steps: int) -> str:
    return (
        f"{OWED_SELECT} WHERE {OWED_SQL} AND {PLAYER_OWES_SQL} AND s.ends_at < $1::timestamptz AND s.ends_at > $1::timestamptz - interval '9 days' "
        f"AND (SELECT count(*) FROM payment_reminders r WHERE r.booking_id = b.id AND r.kind = 'auto') < {steps}"
    )
