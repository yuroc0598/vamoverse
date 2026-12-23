from app.domains.bookings.repo.owed import OWED_AMOUNT_SQL
from app.domains.payments.repo.order_payment_snapshot import (
    REGISTRATION_OUTSIDE_CENTS_SQL,
)

SNAPSHOT_LOCK_SQL = "SELECT id FROM payments WHERE registration_id = ANY($1::text[]) ORDER BY id FOR UPDATE"


BOOKING_SNAPSHOT_AMOUNTS_SQL = f"SELECT b.id, {OWED_AMOUNT_SQL} AS cents FROM bookings b WHERE b.id = ANY($1::text[])"


REGISTRATION_SNAPSHOT_AMOUNTS_SQL = f"SELECT r.id, {REGISTRATION_OUTSIDE_CENTS_SQL} AS cents FROM event_registrations r WHERE r.id = ANY($1::text[])"


ORDER_EVENTS_SQL = 'SELECT DISTINCT event_id AS "eventId" FROM event_registrations WHERE order_id = $1 ORDER BY event_id'

ORDER_REGISTRATIONS_LOCK_SQL = "SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY order_position, created_at, id FOR UPDATE"

FIRST_ORDER_EVENT_SQL = 'SELECT event_id AS "eventId" FROM event_registrations WHERE order_id = $1 ORDER BY id LIMIT 1'

BOOKING_CLAIM_SQL = "SELECT sent_cents AS cents, sent_method AS method FROM bookings WHERE id = $1 AND sent_at IS NOT NULL"

REGISTRATION_CLAIM_SQL = "SELECT sent_cents AS cents, sent_method AS method FROM event_registrations WHERE id = $1 AND sent_at IS NOT NULL"
