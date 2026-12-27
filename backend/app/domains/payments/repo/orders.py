ORDER_COLUMNS = 'id, kind, payer_user_id AS "payerUserId", provider_id AS "providerId", pay_method AS "payMethod"'

FIND_ORDER = f"SELECT {ORDER_COLUMNS} FROM orders WHERE payer_user_id = $1 AND request_id = $2"

GET_ORDER = f"SELECT {ORDER_COLUMNS} FROM orders WHERE id = $1"

GET_ORDER_FOR_UPDATE = f"{GET_ORDER} FOR UPDATE"

INSERT_ORDER = """INSERT INTO orders (id, payer_user_id, provider_id, kind, request_id, pay_method) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (payer_user_id, request_id) DO NOTHING RETURNING id"""

OPEN_CLAIM_BOOKINGS = "SELECT 1 FROM bookings WHERE order_id = $1 AND status IN ('confirmed','attended','late_cancelled','no_show') AND payment_status IN ('due','failed') AND sent_at IS NOT NULL LIMIT 1"

OPEN_CLAIM_REGISTRATIONS = "SELECT 1 FROM event_registrations WHERE order_id = $1 AND status IN ('confirmed','late_cancelled') AND payment_status IN ('due','failed') AND sent_at IS NOT NULL LIMIT 1"

PAY_LATER = "SELECT 1 FROM bookings WHERE order_id = $1 AND card_timing IN ('after_session','day_before') LIMIT 1"

RESHARE_LIST = """SELECT id, price_cents AS price FROM __table__ WHERE order_id = $1 AND status IN ('held','offered','invited','late_cancelled') AND payment_status = 'due' AND pay_method = 'card'
     ORDER BY order_position, created_at, id"""


def reshare_list_sql(table: str) -> str:
    return RESHARE_LIST.replace("__table__", table)


RESHARE_UPDATE = "UPDATE __table__ SET fee_share_cents = $2 WHERE id = $1"


def reshare_update_sql(table: str) -> str:
    return RESHARE_UPDATE.replace("__table__", table)


CANCEL_ORDER = """WITH hit AS (
       UPDATE payments p SET status = 'canceled', updated_at = now() WHERE p.order_id = $1 AND p.status = 'pending' AND p.mode = 'checkout'
       RETURNING COALESCE(p.checkout_lead_id, p.id) AS lead)
     SELECT DISTINCT l.checkout_session_id AS id FROM hit JOIN payments l ON l.id = hit.lead WHERE l.checkout_session_id IS NOT NULL"""

REUSE_GROUP = """SELECT id, __column__ AS target, amount_cents AS "amountCents", processing_fee_cents AS "feeCents", checkout_lead_id AS lead
     FROM payments WHERE order_id = $1 AND status = 'pending' AND mode = 'checkout'"""


def reuse_group_sql(column: str) -> str:
    return REUSE_GROUP.replace("__column__", column)


def order_items_sql(table: str) -> str:
    return (
        'SELECT id, player_id AS "playerId", player_name AS "playerName", price_cents AS "priceCents", '
        "CASE WHEN pay_method = 'card' THEN COALESCE(fee_share_cents, 0) ELSE 0 END AS \"feeCents\",\n"
        '       status, payment_status AS "paymentStatus", pay_method AS "payMethod", sent_at AS "sentAt"\n'
        f"     FROM {table} WHERE order_id = $1 ORDER BY order_position, created_at, id"
    )
