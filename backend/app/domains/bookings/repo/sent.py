from __future__ import annotations

from app.domains.bookings.repo.status import SEAT_SQL
from app.domains.payments.repo.claim_checks import report_sql

ORDER_MEMBERS = "SELECT id FROM bookings WHERE order_id = $1 ORDER BY order_position, created_at, id FOR UPDATE"

SEATS_TAKEN = f"SELECT count(*)::int AS n FROM bookings b WHERE b.session_id = $1 AND b.status IN {SEAT_SQL}"

MARK_SENT = report_sql("bookings", "booking_id", "now()")
MARK_SENT_AT = report_sql("bookings", "booking_id", "$4")
SET_ORDER_IDS = "UPDATE bookings SET order_id = $2, updated_at = now() WHERE id = ANY($1::text[])"

COACH_OF_BOOKING = """SELECT u.display_name AS name, o.title FROM bookings b JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id JOIN offerings o ON o.id = b.offering_id WHERE b.id = $1"""

SESSION_OF_BOOKING = 'SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1'

SIBLING_SESSION_COUNT_SQL = (
    "SELECT count(*)::int AS n FROM sessions sib JOIN sessions me ON me.id = $1 JOIN offerings o ON o.id = me.offering_id"
    " WHERE sib.offering_id = me.offering_id AND (sib.starts_at AT TIME ZONE o.timezone)::date = (me.starts_at AT TIME ZONE o.timezone)::date"
    " AND sib.status IN ('scheduled', 'cancelled', 'completed')"
)
