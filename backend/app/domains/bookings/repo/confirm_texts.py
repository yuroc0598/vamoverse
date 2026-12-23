from __future__ import annotations

from app.domains.bookings.repo.status import OPEN_SQL


def card_left_part_sql(ref: str) -> str:
    return (
        "(SELECT COALESCE(sum(p.amount_cents - p.refund_requested_cents"
        " + p.processing_fee_cents - p.fee_refund_requested_cents), 0)\n"
        f"  FROM payments p WHERE p.booking_id = {ref}"
        " AND p.status IN ('succeeded','partially_refunded'))::int"
    )


_CARD_LEFT_B = card_left_part_sql("b.id")

MONEY_ROW_SQL = (
    'b.player_name AS "playerName", u.display_name AS "payerName", u.id AS "payerId",'
    ' b.pay_method AS "payMethod", b.payment_status AS "paymentStatus", b.status,\n'
    '  COALESCE(b.balance_due_cents, b.price_cents) AS "priceCents",'
    ' b.sent_cents AS "sentCents", b.sent_method AS "sentMethod",'
    ' b.sent_at AS "sentAt", b.not_received_at AS "notReceivedAt",\n'
    "  " + _CARD_LEFT_B + ' AS "cardLeftCents",\n'
    "  (SELECT COALESCE(sum(p.amount_cents - p.refund_requested_cents), 0) FROM payments p"
    " WHERE p.booking_id = b.id AND p.status IN ('succeeded','partially_refunded'))::int"
    ' AS "cardCents"'
)


CANCEL_ROWS = (
    f"SELECT {MONEY_ROW_SQL} FROM bookings b JOIN users u ON u.id = b.booked_by_user_id"
    f" WHERE b.session_id = $1 AND b.status IN {OPEN_SQL}"
    " ORDER BY b.created_at, b.id"
)


RAIN_ROWS = (
    f"SELECT {MONEY_ROW_SQL} FROM bookings b JOIN users u ON u.id = b.booked_by_user_id"
    " JOIN sessions s ON s.id = b.session_id"
    f" WHERE b.session_id = ANY($1) AND b.status IN {OPEN_SQL}"
    " ORDER BY s.starts_at, b.created_at, b.id"
)
