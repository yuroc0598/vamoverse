from app.domains.bookings.repo.owed import (
    OWED_AMOUNT_SQL,
    OWED_SQL,
    PLAYER_OWES_SQL,
    pay_deadline_sql,
)
from app.domains.events.repo.coverage import reg_days_sql
from app.domains.events.repo.events import REG_OWED_SQL
from app.domains.payments.repo.direct import unclaimed_sql

TO_PAY_LESSONS_SQL = f"""SELECT b.id, b.order_id AS "orderId", {pay_deadline_sql("make_interval(hours => pr.cancel_window_hours)")} AS "dueAt", b.charge_failed_at AS "failedAt", b.player_name AS "playerName", o.title, s.starts_at AS "startsAt", o.timezone, {unclaimed_sql("b", OWED_AMOUNT_SQL, PLAYER_OWES_SQL)} AS "amountCents", b.price_cents AS "priceCents", b.fee_share_cents AS "feeShareCents", b.status IN ('confirmed','attended') AS "bookingPurpose", CASE WHEN b.sent_at IS NOT NULL THEN b.sent_cents END AS "claimCents", b.sent_method AS "sentMethod", (b.sent_at IS NULL AND b.not_received_at IS NOT NULL) AS "notArrived", o.pay_methods AS "acceptedMethods",
       b.pay_method AS method, b.payment_status AS status, b.status AS state, u.display_name AS coach, (p.user_id = $1 OR b.player_id IS NULL) AS self, b.player_id AS "playerId", (p.guardian_user_id = $1) AS managed
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = b.player_id
     WHERE (b.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND ({OWED_SQL}) AND {PLAYER_OWES_SQL} ORDER BY s.starts_at, b.created_at, ({unclaimed_sql("b", OWED_AMOUNT_SQL, PLAYER_OWES_SQL)} <= 0), b.order_position, b.player_name, b.id"""


TO_PAY_CAMPS_SQL = f"""SELECT r.id, r.order_id AS "orderId", r.player_name AS "playerName", e.title, o.label, e.timezone,
       (SELECT min(d.starts_at) FROM event_days d WHERE d.id = ANY({reg_days_sql("r", "o")}) AND d.status = 'scheduled') AS "firstAt",
       (SELECT min(d.starts_at) FROM event_days d WHERE d.id = ANY({reg_days_sql("r", "o")}) AND d.status = 'scheduled') - make_interval(days => e.refund_full_days_before) AS "dueAt",
       ARRAY(SELECT d.date::text FROM event_days d WHERE d.id = ANY({reg_days_sql("r", "o")}) AND d.status = 'scheduled' ORDER BY d.date) AS dates,
       {unclaimed_sql("r", "COALESCE(r.balance_due_cents, r.price_cents)")} AS "amountCents", CASE WHEN r.sent_at IS NOT NULL THEN r.sent_cents END AS "claimCents", r.sent_method AS "sentMethod", (r.sent_at IS NULL AND r.not_received_at IS NOT NULL) AS "notArrived", e.pay_methods AS "acceptedMethods", r.pay_method AS method, r.payment_status AS status, u.display_name AS coach, (p.user_id = $1 OR r.player_id IS NULL) AS self, r.player_id AS "playerId", (p.guardian_user_id = $1) AS managed
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id
     JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND {REG_OWED_SQL} ORDER BY r.created_at, r.order_position, r.id"""


TO_PAY_HELD_SQL = f"""SELECT b.id AS "bookingId", NULL AS "registrationId", b.order_id AS "orderId", b.player_name AS "playerName", o.title, s.starts_at AS "startsAt", NULL::text[] AS dates, NULL AS label, o.timezone, b.hold_expires_at AS until,
       (SELECT COALESCE(sum(x.amount_cents + x.processing_fee_cents), 0)::int FROM payments x WHERE x.booking_id = b.id AND x.status = 'pending' AND x.purpose <> 'card_setup') AS "amountCents", b.order_position AS pos, (p.user_id = $1 OR b.player_id IS NULL) AS self, b.player_id AS "playerId", (p.guardian_user_id = $1) AS managed
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id LEFT JOIN players p ON p.id = b.player_id
     WHERE (b.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND b.status = 'held' AND b.hold_expires_at > now()
     UNION ALL
     SELECT NULL, r.id, r.order_id, r.player_name, e.title || ' · ' || o.label, NULL, ARRAY(SELECT d.date::text FROM event_days d WHERE d.id = ANY({reg_days_sql("r", "o")}) AND d.status = 'scheduled' ORDER BY d.date), o.label, e.timezone, r.hold_expires_at,
       (SELECT COALESCE(sum(x.amount_cents + x.processing_fee_cents), 0)::int FROM payments x WHERE x.registration_id = r.id AND x.status = 'pending' AND x.purpose <> 'card_setup'), r.order_position, (p.user_id = $1 OR r.player_id IS NULL), r.player_id, (p.guardian_user_id = $1)
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND r.status = 'held' AND r.hold_expires_at > $2::timestamptz
     ORDER BY until, pos, "bookingId", "registrationId"
"""
