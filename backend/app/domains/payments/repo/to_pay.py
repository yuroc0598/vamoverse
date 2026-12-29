from app.domains.bookings.repo.owed import (
    OWED_AMOUNT_SQL,
    OWED_SQL,
    PLAYER_OWES_SQL,
    pay_deadline_sql,
)
from app.domains.events.repo.coverage import reg_days_sql
from app.domains.events.repo.events import REG_OWED_SQL
from app.domains.payments.repo.direct import unclaimed_sql
from app.domains.payments.repo.holds import held_cents_sql, saves_card_sql
from app.shared.fees import processing_fee_sql

CAMP_OWED_SQL = "COALESCE(r.balance_due_cents, r.price_cents)"


def _camp_card_fee_sql() -> str:
    return (
        "CASE WHEN r.pay_method = 'card' AND r.payment_status = 'due' AND r.sent_at IS NULL "
        f"THEN COALESCE(r.fee_share_cents, {processing_fee_sql(CAMP_OWED_SQL)}) ELSE 0 END"
    )


def _lesson_card_fee_sql() -> str:
    return (
        "CASE WHEN b.pay_method = 'card' AND b.payment_status = 'due' AND b.sent_at IS NULL "
        f"THEN CASE WHEN b.status IN ('confirmed','attended') AND ({OWED_AMOUNT_SQL}) = b.price_cents "
        f"THEN COALESCE(b.fee_share_cents, {processing_fee_sql(OWED_AMOUNT_SQL)}) ELSE {processing_fee_sql(OWED_AMOUNT_SQL)} END "
        "ELSE 0 END"
    )


def camp_first_sql(reg: str = "r", option: str = "o") -> str:
    return f"(SELECT min(d.starts_at) FROM event_days d WHERE d.id = ANY({reg_days_sql(reg, option)}) AND d.status = 'scheduled')"


def camp_due_sql(reg: str = "r", option: str = "o", event: str = "e") -> str:
    return f"{camp_first_sql(reg, option)} - make_interval(days => {event}.refund_full_days_before)"


TO_PAY_LESSONS_SQL = f"""SELECT b.id, b.order_id AS "orderId", {pay_deadline_sql("make_interval(hours => COALESCE(b.cancel_window_hours, pr.cancel_window_hours))")} AS "dueAt", COALESCE(b.owed_since, b.created_at) AS "owedSince", b.charge_failed_at AS "failedAt", b.player_name AS "playerName", o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", COALESCE(b.cancel_window_hours, pr.cancel_window_hours) AS "windowHours", b.card_timing AS "cardTiming", o.timezone, {unclaimed_sql("b", f"{OWED_AMOUNT_SQL} + {_lesson_card_fee_sql()}", PLAYER_OWES_SQL)} AS "amountCents", b.price_cents AS "priceCents", b.fee_share_cents AS "feeShareCents", COALESCE(b.balance_due_cents, b.price_cents) AS "owedCents", b.status IN ('confirmed','attended') AS "bookingPurpose", CASE WHEN b.sent_at IS NOT NULL THEN b.sent_cents END AS "claimCents", b.sent_method AS "sentMethod", (b.sent_at IS NULL AND b.not_received_at IS NOT NULL) AS "notArrived", o.pay_methods AS "acceptedMethods",
       b.pay_method AS method, b.payment_status AS status, b.status AS state, u.display_name AS coach, u.id AS "coachUserId", (p.user_id = $1 OR b.player_id IS NULL) AS self, b.player_id AS "playerId", (p.guardian_user_id = $1) AS managed,
       (SELECT min(p.charge_at) FROM payments p WHERE p.booking_id = b.id AND p.mode = 'off_session' AND p.status = 'pending') AS "plannedAt",
       (EXISTS (SELECT 1 FROM payment_methods pm WHERE pm.user_id = b.booked_by_user_id AND pm.is_default)) AS "cardSaved"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = b.player_id
     WHERE (b.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND ((({OWED_SQL}) AND {PLAYER_OWES_SQL} OR (b.pay_method = 'card' AND b.payment_status = 'due' AND b.status IN ('confirmed','attended','late_cancelled','no_show'))) OR (b.sent_at IS NOT NULL AND b.not_received_at IS NULL AND b.status = 'cancelled' AND b.payment_status IN ('due','failed','none'))) ORDER BY s.starts_at, b.created_at, ({unclaimed_sql("b", f"{OWED_AMOUNT_SQL} + {_lesson_card_fee_sql()}", PLAYER_OWES_SQL)} <= 0), b.order_position, b.player_name, b.id"""


TO_PAY_CAMPS_SQL = f"""SELECT r.id, r.order_id AS "orderId", r.player_name AS "playerName", e.title, o.label, e.kind, e.timezone,
       {camp_first_sql()} AS "firstAt",
       {camp_due_sql()} AS "dueAt",
       ARRAY(SELECT d.date::text FROM event_days d WHERE d.id = ANY({reg_days_sql("r", "o")}) AND d.status = 'scheduled' ORDER BY d.date) AS dates,
       {unclaimed_sql("r", f"{CAMP_OWED_SQL} + {_camp_card_fee_sql()}")} AS "amountCents", CASE WHEN r.sent_at IS NOT NULL THEN r.sent_cents END AS "claimCents", r.sent_method AS "sentMethod", (r.sent_at IS NULL AND r.not_received_at IS NOT NULL) AS "notArrived", e.pay_methods AS "acceptedMethods", r.pay_method AS method, r.payment_status AS status, u.display_name AS coach, u.id AS "coachUserId", (p.user_id = $1 OR r.player_id IS NULL) AS self, r.player_id AS "playerId", (p.guardian_user_id = $1) AS managed
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id
     JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND ({REG_OWED_SQL} OR (r.sent_at IS NOT NULL AND r.not_received_at IS NULL AND r.status IN ('confirmed','cancelled') AND r.payment_status IN ('due','failed','waived','none'))) ORDER BY r.created_at, r.order_position, r.id"""


TO_PAY_HELD_SQL = f"""SELECT b.id AS "bookingId", NULL AS "registrationId", b.order_id AS "orderId", b.player_name AS "playerName", o.title, s.starts_at AS "startsAt", NULL::text[] AS dates, NULL AS label, o.timezone, b.hold_expires_at AS until,
       {held_cents_sql("b", "booking_id")} AS "amountCents", b.order_position AS pos, (p.user_id = $1 OR b.player_id IS NULL) AS self, b.player_id AS "playerId", (p.guardian_user_id = $1) AS managed, o.pay_methods AS "acceptedMethods",
       {saves_card_sql("b", "booking_id")} AS "cardSetup"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id LEFT JOIN players p ON p.id = b.player_id
     WHERE (b.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND b.status = 'held' AND b.hold_expires_at > now()
     UNION ALL
     SELECT NULL, r.id, r.order_id, r.player_name, CASE WHEN e.kind = 'match' THEN e.title || ' · ' || o.label ELSE e.title END, NULL, ARRAY(SELECT d.date::text FROM event_days d WHERE d.id = ANY({reg_days_sql("r", "o")}) AND d.status = 'scheduled' ORDER BY d.date), o.label, e.timezone, r.hold_expires_at,
       {held_cents_sql("r", "registration_id")}, r.order_position, (p.user_id = $1 OR r.player_id IS NULL), r.player_id, (p.guardian_user_id = $1), e.pay_methods,
       {saves_card_sql("r", "registration_id")}
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND r.status = 'held' AND r.hold_expires_at > $2::timestamptz
     ORDER BY until, pos, "bookingId", "registrationId"
"""
