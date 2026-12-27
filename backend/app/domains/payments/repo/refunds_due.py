from typing import Literal


def refund_sums_sql(col: Literal["booking_id", "registration_id"], ref: str) -> str:
    return f'''
  (SELECT COALESCE(sum(d.amount_cents), 0) FROM refunds_due d WHERE d.{col} = {ref} AND d.sent_at IS NULL)::int AS "refundOpenCents",
  (SELECT d.method FROM refunds_due d WHERE d.{col} = {ref} AND d.sent_at IS NULL ORDER BY d.created_at, d.id LIMIT 1) AS "refundOpenMethod",
  (SELECT COALESCE(sum(d.amount_cents), 0) FROM refunds_due d WHERE d.{col} = {ref} AND d.sent_at IS NOT NULL)::int AS "refundSentCents",
  (SELECT d.method FROM refunds_due d WHERE d.{col} = {ref} AND d.sent_at IS NOT NULL ORDER BY d.sent_at DESC, d.id DESC LIMIT 1) AS "refundSentMethod",
  (SELECT max(d.sent_at) FROM refunds_due d WHERE d.{col} = {ref}) AS "refundSentAt"'''


ACKNOWLEDGE_SQL = """WITH eligible AS (
       SELECT d.id FROM refunds_due d
       LEFT JOIN bookings b ON b.id = d.booking_id
       LEFT JOIN event_registrations r ON r.id = d.registration_id
       WHERE d.id = $1 AND d.sent_at IS NOT NULL AND d.payer_ack_required
         AND COALESCE(b.booked_by_user_id, r.booked_by_user_id) = $2
     ), acknowledged AS (
       UPDATE refunds_due d SET payer_acknowledged_at = clock_timestamp()
       FROM eligible e WHERE d.id = e.id AND d.payer_acknowledged_at IS NULL RETURNING d.id
     ) SELECT id FROM eligible"""


def mark_refund_sent_sql(col: Literal["booking_id", "registration_id"]) -> str:
    return f"""UPDATE refunds_due SET sent_at = now(), sent_by_user_id = $2, payer_ack_required = true
     WHERE {col} = $1 AND sent_at IS NULL AND ($3::text IS NULL OR id = $3)
     RETURNING id, amount_cents AS "amountCents", method"""


def clear_refund_notifications_sql(col: Literal["booking_id", "registration_id"]) -> str:
    return f"""DELETE FROM notifications WHERE kind = 'payment.refund_directly' AND dedupe_key LIKE 'payment.refund_directly:%' AND position($1 in dedupe_key) > 0
    AND NOT EXISTS (SELECT 1 FROM refunds_due WHERE {col} = $1 AND sent_at IS NULL)"""


def add_refund_due_sql(col: Literal["booking_id", "registration_id"]) -> str:
    return f"INSERT INTO refunds_due (id, provider_id, {col}, amount_cents, method, reason, from_claim, day_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)"


def refunds_for_sql(col: Literal["booking_id", "registration_id"]) -> str:
    return f"SELECT {refund_sums_sql(col, '$1')}"


def refunds_for_order_sql() -> str:
    ids = "SELECT id FROM event_registrations WHERE order_id = $1"
    return f"""SELECT
  (SELECT COALESCE(sum(d.amount_cents), 0) FROM refunds_due d WHERE d.registration_id IN ({ids}) AND d.sent_at IS NULL)::int AS "refundOpenCents",
  (SELECT d.method FROM refunds_due d WHERE d.registration_id IN ({ids}) AND d.sent_at IS NULL ORDER BY d.created_at, d.id LIMIT 1) AS "refundOpenMethod",
  (SELECT COALESCE(sum(d.amount_cents), 0) FROM refunds_due d WHERE d.registration_id IN ({ids}) AND d.sent_at IS NOT NULL)::int AS "refundSentCents",
  (SELECT d.method FROM refunds_due d WHERE d.registration_id IN ({ids}) AND d.sent_at IS NOT NULL ORDER BY d.sent_at DESC, d.id DESC LIMIT 1) AS "refundSentMethod",
  (SELECT max(d.sent_at) FROM refunds_due d WHERE d.registration_id IN ({ids})) AS "refundSentAt"
"""


TO_REFUND_SQL = """SELECT d.booking_id AS "bookingId", d.registration_id AS "registrationId",
       COALESCE(b.player_name, r.player_name) AS "playerName", u.display_name AS "payerName", COALESCE(o.title, e.title) AS title,
       sum(d.amount_cents)::int AS "amountCents", (array_agg(d.method ORDER BY d.created_at))[1] AS method,
       array_agg(d.reason ORDER BY d.created_at) AS reasons, min(d.created_at) AS since
     FROM refunds_due d
     LEFT JOIN bookings b ON b.id = d.booking_id LEFT JOIN offerings o ON o.id = b.offering_id
     LEFT JOIN event_registrations r ON r.id = d.registration_id LEFT JOIN events e ON e.id = r.event_id
     LEFT JOIN users u ON u.id = COALESCE(b.booked_by_user_id, r.booked_by_user_id)
     WHERE d.provider_id = $1 AND d.sent_at IS NULL
     GROUP BY d.booking_id, d.registration_id, b.player_name, r.player_name, u.display_name, o.title, e.title
     ORDER BY min(d.created_at)"""
