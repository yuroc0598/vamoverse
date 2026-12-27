from __future__ import annotations

from app.domains.bookings.repo.records import BOOKING_COLUMNS

SESSION_OPEN = f"SELECT {BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.status = ANY($2) ORDER BY b.created_at, b.id"

KIDS_BY_BIRTH = """SELECT p.display_name AS name FROM players p WHERE p.id = ANY($1)
    ORDER BY COALESCE(date_part('year', p.birth_date)::int, p.birth_year), p.display_name, p.id"""

ORDER_BILL_MEMBERS = """SELECT b.id, b.price_cents AS price, COALESCE(b.fee_share_cents, 0)::int AS share FROM bookings b
     WHERE b.order_id = $1 AND b.status IN ('held','offered','invited') AND b.payment_status = 'due' AND b.pay_method = 'card'
     ORDER BY b.order_position, b.created_at, b.id"""

ORDER_MONEY = """SELECT b.order_id AS "orderId", b.id, b.price_cents AS price, COALESCE(b.fee_share_cents, 0)::int AS share,
     b.status, b.payment_status AS "paymentStatus" FROM bookings b
     WHERE b.order_id = ANY($1) AND b.status IN ('held','offered','invited') AND b.payment_status = 'due' AND b.pay_method = 'card'
     ORDER BY b.order_id, b.order_position, b.created_at, b.id"""

BOOKING_MONEY = """SELECT b.id, b.session_id AS "sessionId", b.status, b.payment_status AS "paymentStatus", b.price_cents AS "priceCents",
     b.fee_share_cents AS "feeShareCents", b.card_timing AS "cardTiming", b.pay_method AS "payMethod", b.package_purchase_id AS "packagePurchaseId",
     b.order_id AS "orderId", b.sent_cents AS "sentCents", b.sent_method AS "sentMethod", b.sent_back_cents AS "sentBackCents",
     b.balance_due_cents AS "balanceDueCents", b.paid_external_at AS "paidExternalAt", b.moved_at AS "movedAt",
     b.cancel_reported_cents AS "cancelReportedCents", b.cancel_reported_method AS "cancelReportedMethod",
     b.no_show_fee_pct AS "ruleNoShowFeePct", b.late_cancel_fee_pct AS "ruleLateCancelFeePct",
     COALESCE(p.paid, 0)::int AS "paidCents", COALESCE(p.refunded, 0)::int AS "refundRequestedCents" FROM bookings b
     LEFT JOIN (SELECT booking_id, sum(CASE WHEN status = 'succeeded' THEN amount_cents ELSE 0 END)::int AS paid,
       sum(refund_requested_cents + fee_refund_requested_cents)::int AS refunded FROM payments WHERE booking_id = ANY($1) GROUP BY booking_id
     ) p ON p.booking_id = b.id WHERE b.id = ANY($1)"""

WAITLIST_ORDER = (
    f"SELECT {BOOKING_COLUMNS} FROM bookings b WHERE b.session_id = $1 AND b.status = 'waitlisted' "
    "AND NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = $2 AND pb.user_id = b.booked_by_user_id) "
    "ORDER BY b.waitlisted_at, b.created_at, b.id"
)
