from __future__ import annotations

BOOKED_SQL = """SELECT b.id AS "bookingId", b.player_name AS name, u.display_name AS payer, (b.player_id IS NULL OR p.user_id = b.booked_by_user_id) IS TRUE AS self,
       b.session_id AS "sessionId", (b.payment_status = 'paid' OR EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.status IN ('succeeded','partially_refunded') AND p.amount_cents > p.refund_requested_cents)) AS "paidByCard", s.starts_at AS "startsAt", o.timezone
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     JOIN users u ON u.id = b.booked_by_user_id LEFT JOIN players p ON p.id = b.player_id
     WHERE b.session_id = ANY($1) AND b.status = ANY($2) ORDER BY s.starts_at, b.order_position NULLS LAST, b.created_at, b.id"""
