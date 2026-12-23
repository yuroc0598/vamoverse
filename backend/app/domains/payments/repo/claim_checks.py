CHECK_SELECT = (
    "\n"
    '  SELECT c.id, c.provider_id AS "providerId", c.booking_id AS "bookingId", c.registration_id AS "registrationId", c.claim_cents AS "claimCents", c.method,\n'
    "    (EXISTS (SELECT 1 FROM bookings other WHERE other.order_id = b.order_id AND other.id <> b.id)\n"
    '      OR EXISTS (SELECT 1 FROM event_registrations other WHERE other.order_id = r.order_id AND other.id <> r.id)) AS "sharedOrder",\n'
    '    c.claimed_at AS "claimedAt", c.back_cents AS "backCents", c.fee_cents AS "feeCents", c.kind, c.reason,\n'
    '    COALESCE(b.booked_by_user_id, r.booked_by_user_id) AS "payerId", pu.display_name AS "payerName", COALESCE(b.player_name, r.player_name) AS "playerName",\n'
    '    cu.display_name AS "coachName", COALESCE(o.title, e.title) AS title, s.starts_at AS "startsAt", COALESCE(o.timezone, e.timezone) AS timezone\n'
    "  FROM claim_checks c\n"
    "  LEFT JOIN bookings b ON b.id = c.booking_id LEFT JOIN sessions s ON s.id = b.session_id LEFT JOIN offerings o ON o.id = b.offering_id\n"
    "  LEFT JOIN event_registrations r ON r.id = c.registration_id LEFT JOIN events e ON e.id = r.event_id\n"
    "  JOIN users pu ON pu.id = COALESCE(b.booked_by_user_id, r.booked_by_user_id)\n"
    "  JOIN providers pr ON pr.id = c.provider_id JOIN users cu ON cu.id = pr.user_id"
)

OPEN_EXISTING = "SELECT id FROM claim_checks WHERE __col__ = $1 AND answered_at IS NULL FOR UPDATE"


def open_existing_sql(column: str) -> str:
    return OPEN_EXISTING.replace("__col__", column)


BUMP_CLAIM = "UPDATE claim_checks SET back_cents = back_cents + $2, reason = $3 WHERE id = $1"

INSERT_CLAIM = """INSERT INTO claim_checks (id, provider_id, booking_id, registration_id, claim_cents, method, claimed_at, back_cents, fee_cents, kind, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT DO NOTHING"""

LIST_OPEN = f"{CHECK_SELECT} WHERE c.provider_id = $1 AND c.answered_at IS NULL ORDER BY c.created_at, c.id"

ANSWER_ROW = f"{CHECK_SELECT} WHERE c.id = $1 AND c.provider_id = $2 FOR UPDATE OF c"

ANSWERED_FLAG = "SELECT 1 FROM claim_checks WHERE id = $1 AND answered_at IS NOT NULL"

MARK_ANSWERED = "UPDATE claim_checks SET got = true, answered_at = now() WHERE id = $1"

REFUND_DUE_INSERT = "INSERT INTO refunds_due (id, provider_id, __col__, amount_cents, method, reason, from_claim) VALUES ($1, $2, $3, $4, $5, $6, true)"


def refund_due_sql(column: str) -> str:
    return REFUND_DUE_INSERT.replace("__col__", column)


CLAIM_STATE = """SELECT c.claim_cents AS "claimCents", c.back_cents AS "backCents", c.method, c.got, c.answered_at AS "answeredAt", c.provider_id AS "providerId", u.display_name AS coach
     FROM claim_checks c JOIN providers p ON p.id = c.provider_id JOIN users u ON u.id = p.user_id
     WHERE c.__col__ = $1 ORDER BY c.created_at DESC LIMIT 1"""


def claim_state_sql(column: str) -> str:
    return CLAIM_STATE.replace("__col__", column)
