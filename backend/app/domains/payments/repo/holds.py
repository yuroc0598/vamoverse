from app.shared.fees import processing_fee_sql

HELD_GROUP = """SELECT p.purpose, sum(g.amount_cents + g.processing_fee_cents)::int AS cents, array_agg(COALESCE(b.player_name, r.player_name) ORDER BY COALESCE(b.order_position, r.order_position), g.created_at, g.id) AS names
     FROM payments p JOIN payments g ON g.status = 'pending' AND (g.id = COALESCE(p.checkout_lead_id, p.id) OR g.checkout_lead_id = COALESCE(p.checkout_lead_id, p.id))
     LEFT JOIN bookings b ON b.id = g.booking_id LEFT JOIN event_registrations r ON r.id = g.registration_id
     WHERE p.__col__ = $1 AND p.status = 'pending' GROUP BY p.id, p.purpose, p.created_at ORDER BY p.created_at DESC, p.id DESC LIMIT 1"""


def held_group_sql(col: str) -> str:
    return HELD_GROUP.replace("__col__", col)


def held_cents_sql(row: str, column: str) -> str:
    open_page = f"x.{column} = {row}.id AND x.status = 'pending' AND x.amount_cents = {row}.price_cents"
    page = f"SELECT sum(x.amount_cents + x.processing_fee_cents)::int FROM payments x WHERE {open_page}"
    next_page = f"{row}.price_cents + COALESCE({row}.fee_share_cents, {processing_fee_sql(f'{row}.price_cents')})"
    pays_now = f"{row}.status = 'held' AND {row}.pay_method = 'card' AND NOT {saves_card_sql(row, column)}"
    return f"COALESCE(({page} AND x.purpose <> 'card_setup'), CASE WHEN {pays_now} THEN {next_page} ELSE 0 END)"


def saves_card_sql(row: str, column: str) -> str:
    open_page = (
        f"SELECT x.purpose = 'card_setup' FROM payments x WHERE x.{column} = {row}.id AND x.status = 'pending' ORDER BY x.created_at DESC, x.id DESC LIMIT 1"
    )
    next_page = f"COALESCE({row}.card_timing IN ('after_session', 'day_before'), false)" if column == "booking_id" else "false"
    return f"COALESCE(({open_page}), {next_page})"
