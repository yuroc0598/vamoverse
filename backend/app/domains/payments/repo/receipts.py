SNAPSHOT_COLUMNS = (
    'status, payment_status AS "paymentStatus", pay_method AS "payMethod", sent_method AS "sentMethod", sent_at AS "sentAt", sent_cents AS "sentCents",\n'
    '  sent_back_cents AS "sentBackCents", not_received_at AS "notReceivedAt", balance_due_cents AS "balanceDueCents"'
)

RECORD_RECEIPT = """INSERT INTO outside_receipts (id, provider_id, booking_id, registration_id, amount_cents, method, received_at, claim_key)
     VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, now()), $8) ON CONFLICT (claim_key) DO NOTHING RETURNING id"""

CANCEL_OPEN = """WITH c AS (SELECT id, status FROM payments WHERE __col__ = $1 AND status IN ('pending','failed') FOR UPDATE)
     UPDATE payments p SET status = 'canceled', updated_at = now() FROM c WHERE p.id = c.id RETURNING c.id, c.status"""


def cancel_open_sql(col: str) -> str:
    return CANCEL_OPEN.replace("__col__", col)


UNDO_SINCE = """SELECT 1 FROM refunds_due WHERE __col__ = $1 AND created_at >= $2
     UNION ALL SELECT 1 FROM payments WHERE __col__ = $1 AND (created_at > (SELECT paid_external_at FROM __table__ WHERE id = $1) OR updated_at > (SELECT paid_external_at FROM __table__ WHERE id = $1))
     UNION ALL SELECT 1 FROM payments WHERE id = ANY($3) AND status <> 'canceled'"""


def undo_since_sql(col: str, table: str) -> str:
    return UNDO_SINCE.replace("__col__", col).replace("__table__", table)


UNDO_RESTORE = "UPDATE payments SET status = $2, updated_at = now() WHERE id = $1 AND status = 'canceled'"

LIVE_RECEIPTS = "amount_cents > 0 AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = outside_receipts.id)"

REVERSE_CLEAR_KEY = "UPDATE outside_receipts SET claim_key = NULL WHERE id = $1"

REVERSE_INSERT = f"""INSERT INTO outside_receipts (id, provider_id, booking_id, registration_id, amount_cents, method, received_at, reverses_id)
     SELECT $2, provider_id, booking_id, registration_id, -amount_cents, method, received_at, id FROM outside_receipts WHERE id = $1 AND {LIVE_RECEIPTS}"""

LIVE_LIST = f"""SELECT id, provider_id AS "providerId", amount_cents AS "amountCents", method, received_at AS "receivedAt" FROM outside_receipts WHERE __col__ = $1 AND {LIVE_RECEIPTS} ORDER BY received_at, id"""


def live_list_sql(col: str) -> str:
    return LIVE_LIST.replace("__col__", col)


FIX_BACK = "SELECT sent_at IS NOT NULL AS sent FROM refunds_due WHERE __col__ = $1"


def fix_back_sql(col: str) -> str:
    return FIX_BACK.replace("__col__", col)


CHANGE_INSERT = (
    "INSERT INTO outside_receipts (id, provider_id, booking_id, registration_id, amount_cents, method, received_at) VALUES ($1, $2, $3, $4, $5, $6, $7)"
)
