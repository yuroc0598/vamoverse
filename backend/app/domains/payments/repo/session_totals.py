from app.domains.bookings.repo.owed import COACH_OWED_SQL, OWED_AMOUNT_SQL, UPCOMING_UNPAID_SQL
from app.domains.payments.repo.direct import unclaimed_sql


def card_leg(id_col: str) -> str:
    return f"""
  SELECT {id_col} AS id, COALESCE(SUM(p.amount_cents), 0)::int AS n
  FROM payments p JOIN bookings b ON b.id = p.booking_id
  WHERE {id_col} = ANY($1::text[]) AND b.provider_id = $2
    AND p.purpose <> 'card_setup' AND p.paid_at IS NOT NULL
  GROUP BY {id_col}"""


def refund_leg(id_col: str) -> str:
    return f"""
  SELECT {id_col} AS id, COALESCE(SUM(-r.amount_cents), 0)::int AS n
  FROM payment_refunds r JOIN payments p ON p.id = r.payment_id JOIN bookings b ON b.id = p.booking_id
  WHERE {id_col} = ANY($1::text[]) AND b.provider_id = $2
  GROUP BY {id_col}"""


def receipt_leg(id_col: str) -> str:
    return f"""
  SELECT {id_col} AS id, COALESCE(SUM(rc.amount_cents), 0)::int AS n
  FROM outside_receipts rc JOIN bookings b ON b.id = rc.booking_id
  WHERE {id_col} = ANY($1::text[]) AND b.provider_id = $2 AND rc.reverses_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = rc.id)
  GROUP BY {id_col}"""


def sent_back_leg(id_col: str) -> str:
    return f"""
  SELECT {id_col} AS id, COALESCE(SUM(-d.amount_cents), 0)::int AS n
  FROM refunds_due d JOIN bookings b ON b.id = d.booking_id
  WHERE {id_col} = ANY($1::text[]) AND b.provider_id = $2 AND d.sent_at IS NOT NULL
  GROUP BY {id_col}"""


def owed_leg(id_col: str) -> str:
    return f"""
  SELECT {id_col} AS id, COALESCE(SUM({unclaimed_sql("b", OWED_AMOUNT_SQL)}), 0)::int AS n
  FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN providers pr ON pr.id = b.provider_id
  WHERE {id_col} = ANY($1::text[]) AND b.provider_id = $2 AND (({COACH_OWED_SQL}) OR ({UPCOMING_UNPAID_SQL}))
  GROUP BY {id_col}"""


EVENT_CARD_LEG = """
  SELECT r.event_id AS id, COALESCE(SUM(p.amount_cents), 0)::int AS n
  FROM payments p JOIN event_registrations r ON r.id = p.registration_id
  WHERE r.event_id = ANY($1::text[]) AND r.provider_id = $2
    AND p.purpose <> 'card_setup' AND p.paid_at IS NOT NULL
  GROUP BY r.event_id"""

EVENT_REFUND_LEG = """
  SELECT r.event_id AS id, COALESCE(SUM(-rf.amount_cents), 0)::int AS n
  FROM payment_refunds rf JOIN payments p ON p.id = rf.payment_id JOIN event_registrations r ON r.id = p.registration_id
  WHERE r.event_id = ANY($1::text[]) AND r.provider_id = $2
  GROUP BY r.event_id"""

EVENT_RECEIPT_LEG = """
  SELECT r.event_id AS id, COALESCE(SUM(rc.amount_cents), 0)::int AS n
  FROM outside_receipts rc JOIN event_registrations r ON r.id = rc.registration_id
  WHERE r.event_id = ANY($1::text[]) AND r.provider_id = $2 AND rc.reverses_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = rc.id)
  GROUP BY r.event_id"""

EVENT_SENT_BACK_LEG = """
  SELECT r.event_id AS id, COALESCE(SUM(-d.amount_cents), 0)::int AS n
  FROM refunds_due d JOIN event_registrations r ON r.id = d.registration_id
  WHERE r.event_id = ANY($1::text[]) AND r.provider_id = $2 AND d.sent_at IS NOT NULL
  GROUP BY r.event_id"""

EVENT_OWED_LEG = (
    "\n"
    "  SELECT r.event_id AS id, COALESCE(SUM(" + unclaimed_sql("r", "COALESCE(r.balance_due_cents, r.price_cents)") + "), 0)::int AS n\n"
    "  FROM event_registrations r\n"
    "  WHERE r.event_id = ANY($1::text[]) AND r.provider_id = $2 AND r.status = 'confirmed' AND r.payment_status IN ('due','failed')\n"
    "  GROUP BY r.event_id"
)
