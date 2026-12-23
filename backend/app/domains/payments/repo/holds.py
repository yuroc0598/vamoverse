HELD_GROUP = """SELECT p.purpose, sum(g.amount_cents + g.processing_fee_cents)::int AS cents, array_agg(COALESCE(b.player_name, r.player_name) ORDER BY COALESCE(b.order_position, r.order_position), g.created_at, g.id) AS names
     FROM payments p JOIN payments g ON g.status = 'pending' AND (g.id = COALESCE(p.checkout_lead_id, p.id) OR g.checkout_lead_id = COALESCE(p.checkout_lead_id, p.id))
     LEFT JOIN bookings b ON b.id = g.booking_id LEFT JOIN event_registrations r ON r.id = g.registration_id
     WHERE p.__col__ = $1 AND p.status = 'pending' GROUP BY p.id, p.purpose, p.created_at ORDER BY p.created_at DESC, p.id DESC LIMIT 1"""


def held_group_sql(col: str) -> str:
    return HELD_GROUP.replace("__col__", col)
