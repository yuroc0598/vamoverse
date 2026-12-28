from app.domains.bookings.repo.move_requests import CHANGE_COLUMNS
from app.domains.bookings.repo.owed import pay_deadline_sql
from app.domains.events.repo.coverage import OWED_SINCE_SQL
from app.domains.payments.repo.to_pay import camp_due_sql, camp_first_sql

ORDER_BOOKINGS = f"""SELECT b.id, b.player_id AS "playerId", b.player_name AS "playerName", b.price_cents AS "priceCents",
       b.fee_share_cents AS "feeShareCents", b.status, b.payment_status AS "paymentStatus", b.pay_method AS "payMethod",
       b.card_timing AS "cardTiming", b.sent_at AS "sentAt", b.not_received_at AS "notReceivedAt", b.balance_due_cents AS "balanceDueCents",
       b.session_id AS "sessionId", pl.guardian_user_id IS NOT NULL AS "isKid", b.order_id AS "orderId",
       b.sent_method AS "sentMethod",
       {pay_deadline_sql("make_interval(hours => COALESCE(b.cancel_window_hours, pr.cancel_window_hours))")} AS "dueAt",
       COALESCE(b.owed_since, b.created_at) AS "owedSince", b.charge_failed_at AS "failedAt",
       s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status AS "sessionStatus", o.title AS "offeringTitle", o.timezone,
       COALESCE(s.location_name, sc.name, c.name, o.location_name) AS place
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id
       LEFT JOIN players pl ON pl.id = b.player_id LEFT JOIN courts sc ON sc.id = s.court_id LEFT JOIN courts c ON c.id = o.court_id
     WHERE b.order_id = $1 ORDER BY s.starts_at, b.order_position, b.created_at, b.id"""

ORDER_REGS = f"""SELECT r.id, r.player_id AS "playerId", r.player_name AS "playerName", r.price_cents AS "priceCents",
       r.status, r.payment_status AS "paymentStatus", r.pay_method AS "payMethod",
       r.sent_at AS "sentAt", r.not_received_at AS "notReceivedAt",
       pl.guardian_user_id IS NOT NULL AS "isKid", r.event_id AS "eventId", r.booked_by_user_id AS "bookedByUserId",
       r.day_ids AS "dayIds", r.billed_day_ids AS "billedDayIds", r.billed_day_starts AS "billedDayStarts", o.day_ids AS "optionDayIds",
       r.billed_late_day_ids AS "billedLateDayIds",
       e.title AS "eventTitle", e.timezone, e.kind AS "eventKind", r.sent_method AS "sentMethod",
       {camp_due_sql()} AS "dueAt", {OWED_SINCE_SQL} AS "owedSince", {camp_first_sql()} AS "startsAt",
       COALESCE(e.location_name, c.name) AS place
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id
       LEFT JOIN players pl ON pl.id = r.player_id LEFT JOIN courts c ON c.id = e.court_id
     WHERE r.order_id = $1 ORDER BY r.order_position, r.created_at, r.id"""

ORDER_DAYS = """SELECT d.id, COALESCE(f.starts, d.starts_at) AS "startsAt", COALESCE(f.starts, d.starts_at) + (d.ends_at - d.starts_at) AS "endsAt", d.status
     FROM event_days d LEFT JOIN unnest($1::text[], $2::timestamptz[]) AS f(id, starts) ON f.id = d.id
     WHERE d.id = ANY($1) ORDER BY COALESCE(f.starts, d.starts_at), d.id"""

ORDER_PARTIES = """SELECT up.display_name AS "payerName", uc.display_name AS "coachName"
     FROM orders od JOIN users up ON up.id = od.payer_user_id JOIN providers pr ON pr.id = od.provider_id JOIN users uc ON uc.id = pr.user_id
     WHERE od.id = $1"""

BOOKING_PAYMENTS = """SELECT booking_id AS "itemId", amount_cents AS "amountCents", processing_fee_cents AS "feeCents",
       refund_requested_cents AS "refundCents", fee_refund_requested_cents AS "feeRefundCents", status, purpose
     FROM payments WHERE booking_id = ANY($1)"""

REG_PAYMENTS = """SELECT registration_id AS "itemId", amount_cents AS "amountCents", processing_fee_cents AS "feeCents",
       refund_requested_cents AS "refundCents", fee_refund_requested_cents AS "feeRefundCents",
       refund_day_id AS "refundDayId", status, purpose
     FROM payments WHERE registration_id = ANY($1)"""

BOOKING_REFUNDS_DUE = """SELECT booking_id AS "itemId", COALESCE(sum(amount_cents), 0)::int AS due
     FROM refunds_due WHERE booking_id = ANY($1) GROUP BY booking_id"""

REG_REFUNDS_DUE = """SELECT registration_id AS "itemId", COALESCE(sum(amount_cents), 0)::int AS due
     FROM refunds_due WHERE registration_id = ANY($1) GROUP BY registration_id"""

FIRST_ORDER_EVENT = 'SELECT event_id AS "eventId" FROM event_registrations WHERE order_id = $1 ORDER BY order_position, created_at, id LIMIT 1'

OPEN_DAY_CHANGES = (
    f"SELECT {CHANGE_COLUMNS} FROM move_changes c JOIN move_dates d ON d.change_id = c.id"
    " WHERE d.day_id = $1 AND c.state = 'open' ORDER BY c.created_at DESC, c.id DESC LIMIT 1"
)

DAY_RECORDED = """SELECT p.registration_id AS "regId", r.day_id AS "dayId",
       COALESCE(sum(r.amount_cents + r.processing_fee_cents), 0)::int AS back
     FROM payment_refunds r JOIN payments p ON p.id = r.payment_id
     WHERE p.registration_id = ANY($1) AND r.day_id IS NOT NULL GROUP BY p.registration_id, r.day_id"""

BOOKING_CARD_PAID = """SELECT paid_at AS at FROM payments
     WHERE booking_id = ANY($1) AND status IN ('succeeded','partially_refunded','refunded') AND purpose <> 'card_setup' AND paid_at IS NOT NULL"""

REG_CARD_PAID = """SELECT paid_at AS at FROM payments
     WHERE registration_id = ANY($1) AND status IN ('succeeded','partially_refunded','refunded') AND purpose <> 'card_setup' AND paid_at IS NOT NULL"""

BOOKING_OUTSIDE_PAID = """SELECT received_at AS at, method FROM outside_receipts WHERE booking_id = ANY($1)"""

RECEIVED_CENTS = """SELECT x.id AS "itemId", sum(x.cents)::int AS cents FROM (
       SELECT __col__ AS id, amount_cents AS cents FROM payments
         WHERE __col__ = ANY($1) AND status IN ('succeeded','partially_refunded','refunded') AND purpose <> 'card_setup'
       UNION ALL SELECT __col__, amount_cents FROM outside_receipts WHERE __col__ = ANY($1)) x GROUP BY x.id"""

REG_OUTSIDE_PAID = """SELECT received_at AS at, method FROM outside_receipts WHERE registration_id = ANY($1)"""
