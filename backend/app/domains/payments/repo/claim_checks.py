from app.domains.events.repo.coverage import reg_days_sql
from app.domains.events.repo.events import REG_OWED_SQL

LIVE = "o.amount_cents > 0 AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = o.id)"


def recorded_since_sql(registration_id: str, since: str) -> str:
    return (
        "SELECT COALESCE(sum(o.amount_cents), 0)::int AS cents, min(o.created_at) AS since FROM outside_receipts o"
        f" WHERE o.registration_id = {registration_id} AND o.created_at >= date_trunc('milliseconds', {since}) AND {LIVE}"
    )


def in_and_out_sql(registration_id: str) -> str:
    return (
        f"SELECT (SELECT COALESCE(sum(o.amount_cents), 0)::int FROM outside_receipts o WHERE o.registration_id = {registration_id} AND {LIVE}) AS got,"
        " COALESCE(sum(d.amount_cents), 0)::int AS gone, COALESCE(sum(d.amount_cents) FILTER (WHERE d.sent_at IS NOT NULL), 0)::int AS sent"
        f" FROM refunds_due d WHERE d.registration_id = {registration_id}"
    )


def back_already_sql(registration_id: str) -> str:
    return (
        "(SELECT COALESCE(sum(d.amount_cents), 0)::int FROM refunds_due d"
        f" WHERE d.registration_id = {registration_id} AND d.from_claim AND d.created_at >= had.since)"
    )


def left_open_sql(claim: str) -> str:
    return (
        f"CASE WHEN had.cents >= {claim} AND {REG_OWED_SQL}"
        " THEN GREATEST(0, COALESCE(r.balance_due_cents, r.price_cents) - GREATEST(0, m.got - m.gone - r.paid_external_cents)) ELSE 0 END"
    )


OFF_THE_BILL = "GREATEST(0, r.sent_cents - COALESCE(r.balance_due_cents, r.price_cents))"

SIGNUP_TERMS = (
    f'COALESCE((SELECT k.back_cents FROM claim_checks k WHERE k.registration_id = r.id AND k.answered_at IS NULL), {OFF_THE_BILL}) AS "backCents",'
    f' had.cents AS "recordedCents", {back_already_sql("r.id")} AS "returnedCents", m.got AS "gotCents", m.gone AS "goneCents", m.sent AS "goneSentCents",'
    f' {left_open_sql("r.sent_cents")} AS "leftOpenCents"'
)

SIGNUP_MONEY = f"CROSS JOIN LATERAL ({recorded_since_sql('r.id', 'r.sent_at')}) had CROSS JOIN LATERAL ({in_and_out_sql('r.id')}) m"

BOOKING_TERMS = (
    '(SELECT k.back_cents FROM claim_checks k WHERE k.booking_id = b.id AND k.answered_at IS NULL) AS "backCents", 0 AS "recordedCents", 0 AS "returnedCents",'
    ' NULL::int AS "gotCents", 0 AS "goneCents", 0 AS "goneSentCents", 0 AS "leftOpenCents"'
)


CHECK_SELECT = (
    "\n"
    '  SELECT c.id, c.provider_id AS "providerId", c.booking_id AS "bookingId", c.registration_id AS "registrationId", c.claim_cents AS "claimCents", c.method,\n'
    '    COALESCE(b.order_id, r.order_id) AS "orderId",\n'
    "    (EXISTS (SELECT 1 FROM bookings other WHERE other.order_id = b.order_id AND other.id <> b.id)\n"
    '      OR EXISTS (SELECT 1 FROM event_registrations other WHERE other.order_id = r.order_id AND other.id <> r.id)) AS "sharedOrder",\n'
    '    c.claimed_at AS "claimedAt", CASE WHEN r.sent_at IS NULL AND had.cents > 0 AND had.cents < c.claim_cents THEN c.claim_cents - had.cents\n'
    "      WHEN r.sent_at IS NULL AND r.status IN ('confirmed','late_cancelled','withdrawn') AND r.payment_status IN ('due','failed','waived')\n"
    '      AND c.claim_cents >= COALESCE(r.balance_due_cents, r.price_cents) THEN c.claim_cents - COALESCE(r.balance_due_cents, r.price_cents) ELSE c.back_cents END AS "backCents",\n'
    '    c.back_unsure AS "backUnsure", c.fee_cents AS "feeCents", c.kind, c.reason, c.answered_at AS "answeredAt",\n'
    '    COALESCE(b.booked_by_user_id, r.booked_by_user_id) AS "payerId", pu.display_name AS "payerName", COALESCE(b.player_name, r.player_name) AS "playerName",\n'
    '    cu.display_name AS "coachName", COALESCE(o.title, e.title) AS title, s.starts_at AS "startsAt", COALESCE(o.timezone, e.timezone) AS timezone,\n'
    f'    had.cents AS "recordedCents", {back_already_sql("c.registration_id")} AS "returnedCents",\n'
    '    CASE WHEN c.registration_id IS NOT NULL THEN m.got END AS "gotCents", m.gone AS "goneCents", m.sent AS "goneSentCents",\n'
    f'    {left_open_sql("c.claim_cents")} AS "leftOpenCents"\n'
    "  FROM claim_checks c\n"
    f"  CROSS JOIN LATERAL ({recorded_since_sql('c.registration_id', 'c.claimed_at')}) had\n"
    f"  CROSS JOIN LATERAL ({in_and_out_sql('c.registration_id')}) m\n"
    "  LEFT JOIN bookings b ON b.id = c.booking_id LEFT JOIN sessions s ON s.id = b.session_id LEFT JOIN offerings o ON o.id = b.offering_id\n"
    "  LEFT JOIN event_registrations r ON r.id = c.registration_id LEFT JOIN events e ON e.id = r.event_id\n"
    "  JOIN users pu ON pu.id = COALESCE(b.booked_by_user_id, r.booked_by_user_id)\n"
    "  JOIN providers pr ON pr.id = c.provider_id JOIN users cu ON cu.id = pr.user_id"
)


OPEN_EXISTING = "SELECT id FROM claim_checks WHERE __col__ = $1 AND answered_at IS NULL FOR UPDATE"


def open_existing_sql(column: str) -> str:
    return OPEN_EXISTING.replace("__col__", column)


BUMP_CLAIM = "UPDATE claim_checks SET back_cents = GREATEST(back_cents, $4) + $2, reason = $3 WHERE id = $1"


def report_sql(table: str, column: str, sent_at: str) -> str:
    return (
        f"WITH told AS (UPDATE {table} SET sent_method = $2, sent_at = {sent_at}, sent_cents = $3, not_received_at = NULL, updated_at = now() WHERE id = $1"
        " RETURNING id, sent_method, sent_at, sent_cents), asked AS (UPDATE claim_checks c SET claim_cents = told.sent_cents, method = told.sent_method,"
        f" claimed_at = told.sent_at, back_cents = 0, back_unsure = false FROM told WHERE c.{column} = told.id AND c.answered_at IS NULL)"
        ' SELECT sent_at AS "sentAt" FROM told'
    )


INSERT_CLAIM = """INSERT INTO claim_checks (id, provider_id, booking_id, registration_id, claim_cents, method, claimed_at, back_cents, fee_cents, kind, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT DO NOTHING"""

ON_THE_BILL = (
    "((b.id IS NOT NULL AND b.sent_at IS NOT NULL AND b.not_received_at IS NULL"
    " AND b.payment_status IN ('due','failed','none')"
    " AND b.status IN ('confirmed','attended','late_cancelled','no_show','cancelled'))"
    " OR (r.id IS NOT NULL AND r.sent_at IS NOT NULL AND r.not_received_at IS NULL"
    " AND r.payment_status IN ('due','failed','waived','none')"
    " AND r.status IN ('confirmed','cancelled','late_cancelled')))"
)

LIST_OPEN = f"{CHECK_SELECT} WHERE c.provider_id = $1 AND c.answered_at IS NULL AND NOT {ON_THE_BILL} ORDER BY c.created_at, c.id"

OPEN_FOR_TARGETS = (
    f"{CHECK_SELECT} WHERE c.answered_at IS NULL AND (c.booking_id = ANY($1) OR c.registration_id = ANY($2)) ORDER BY c.created_at DESC, c.id DESC"
)

ANSWER_ROW = f"{CHECK_SELECT} WHERE c.id = $1 AND c.provider_id = $2 FOR UPDATE OF c"

QUESTION_AT_CLOSING = (
    "UPDATE claim_checks c SET back_unsure = NOT $3::boolean, back_cents = CASE WHEN NOT $3::boolean THEN 0 WHEN $2::int >= 100 THEN c.claim_cents"
    " ELSE GREATEST(0, c.claim_cents - r.bill) + floor(LEAST(r.bill, c.claim_cents) * $2::int / 100.0 + 0.5)::int END"
    " FROM (SELECT id, COALESCE(balance_due_cents, price_cents) AS bill FROM event_registrations"
    " WHERE id = $1 AND sent_at IS NULL AND payment_status IN ('due','failed','waived')) r"
    " WHERE c.registration_id = r.id AND c.answered_at IS NULL"
)

MARK_ANSWERED = "UPDATE claim_checks SET got = true, answered_at = now() WHERE id = $1"

MARK_DENIED = "UPDATE claim_checks SET got = false, answered_at = now() WHERE id = $1"

OPEN_IN_ORDER = (
    "SELECT c.id FROM claim_checks c LEFT JOIN bookings b ON b.id = c.booking_id LEFT JOIN event_registrations r ON r.id = c.registration_id"
    " WHERE c.provider_id = $1 AND c.answered_at IS NULL AND (b.order_id = $2 OR r.order_id = $2)"
)

OPEN_FOR_ORDER = f"{OPEN_IN_ORDER} AND {ON_THE_BILL} ORDER BY c.created_at, c.id FOR UPDATE OF c"

ALL_FOR_ORDER = f"{CHECK_SELECT} WHERE c.provider_id = $1 AND (b.order_id = $2 OR r.order_id = $2) ORDER BY c.created_at, c.id FOR UPDATE OF c"

BILL_NOW = (
    "SELECT COALESCE(sum(CASE WHEN x.kept > 0 AND x.kept < x.owed THEN x.kept ELSE x.owed END), 0)::int AS cents FROM (SELECT c.claim_cents - c.back_cents AS kept,"
    " CASE WHEN b.status IN ('confirmed','attended','late_cancelled','no_show') AND b.payment_status IN ('due','failed','charging')"
    f" THEN COALESCE(b.balance_due_cents, b.price_cents) WHEN {REG_OWED_SQL} THEN COALESCE(r.balance_due_cents, r.price_cents) ELSE 0 END AS owed"
    " FROM claim_checks c LEFT JOIN bookings b ON b.id = c.booking_id LEFT JOIN event_registrations r ON r.id = c.registration_id WHERE c.id = ANY($1)) x"
)

ANOTHER_SUM_BEFORE = (
    "SELECT b.id FROM bookings b JOIN claim_checks c ON c.booking_id = b.id WHERE b.id = ANY($1) AND NOT c.got AND c.claim_cents <> b.sent_cents"
    " UNION SELECT r.id FROM event_registrations r JOIN claim_checks c ON c.registration_id = r.id WHERE r.id = ANY($1) AND NOT c.got AND c.claim_cents <> r.sent_cents"
)

OPEN_FOR_TARGET = "SELECT id FROM claim_checks WHERE __col__ = $1 AND provider_id = $2 AND answered_at IS NULL ORDER BY created_at, id LIMIT 1 FOR UPDATE"

SIBLING_OPEN = (
    "SELECT c2.id FROM claim_checks c2 LEFT JOIN bookings b ON b.id = c2.booking_id LEFT JOIN event_registrations r ON r.id = c2.registration_id"
    " WHERE c2.provider_id = $1 AND c2.answered_at IS NULL AND c2.id <> $2 AND (b.order_id = $3 OR r.order_id = $3)"
    f" AND c2.claimed_at = $4 AND {ON_THE_BILL} AND EXISTS (SELECT 1 FROM claim_checks c LEFT JOIN bookings b ON b.id = c.booking_id"
    f" LEFT JOIN event_registrations r ON r.id = c.registration_id WHERE c.id = $2 AND {ON_THE_BILL}) LIMIT 1 FOR UPDATE OF c2"
)

OPEN_REPORT = "__t__.sent_at IS NOT NULL AND __t__.not_received_at IS NULL AND NOT EXISTS (SELECT 1 FROM claim_checks c WHERE c.__col__ = __t__.id AND c.answered_at IS NULL)"

SENT_UNCHECKED = (
    "SELECT 'booking' AS kind, b.id, b.sent_method AS method, b.sent_at AS \"claimedAt\", b.sent_cents AS cents, 0 AS back"
    " FROM bookings b WHERE b.provider_id = $1 AND (b.order_id = $2 OR b.id = $3) AND b.payment_status IN ('due','failed','charging')"
    f" AND b.status IN ('confirmed','attended','late_cancelled','no_show') AND {OPEN_REPORT.replace('__t__', 'b').replace('__col__', 'booking_id')}"
    " UNION ALL "
    f"SELECT 'registration' AS kind, r.id, r.sent_method AS method, r.sent_at AS \"claimedAt\", r.sent_cents AS cents, {OFF_THE_BILL} AS back"
    " FROM event_registrations r WHERE r.provider_id = $1 AND (r.order_id = $2 OR r.id = $4) AND r.payment_status IN ('due','failed','charging')"
    f" AND r.status IN ('confirmed','attended','late_cancelled') AND {OPEN_REPORT.replace('__t__', 'r').replace('__col__', 'registration_id')}"
)

ANSWERED_YES = (
    "SELECT sum(c.claim_cents)::int AS claimed, sum(c.claim_cents - c.back_cents)::int AS kept, array_agg((SELECT x.method FROM outside_receipts x"
    " WHERE x.booking_id = b.id OR x.registration_id = r.id ORDER BY x.created_at DESC, x.id LIMIT 1)) AS methods FROM claim_checks c LEFT JOIN bookings b ON b.id = c.booking_id LEFT JOIN event_registrations r ON r.id = c.registration_id"
    " WHERE c.provider_id = $1 AND c.got AND (b.order_id = $2 OR r.order_id = $2 OR r.id = $3) HAVING count(*) > 0"
)

REPORTED = "provider_id = $1 AND (order_id = $2 OR id = $3 OR id = (SELECT registration_id FROM claim_checks WHERE id = $4))"

LOCKS = (
    "SELECT pg_advisory_xact_lock(hashtext($1)) WHERE EXISTS (SELECT 1 FROM bookings WHERE provider_id = $1"
    " AND (order_id = $2 OR id = $3 OR id = (SELECT booking_id FROM claim_checks WHERE id = $4)))",
    f"SELECT 1 FROM events WHERE id IN (SELECT event_id FROM event_registrations WHERE {REPORTED}) ORDER BY id FOR UPDATE",
    f"SELECT 1 FROM event_registrations WHERE {REPORTED} ORDER BY order_position, created_at, id FOR UPDATE",
)

ANY_FOR_TARGET = "SELECT 1 FROM claim_checks WHERE __col__ = $1 AND provider_id = $2 LIMIT 1"

DENY_BOOKING = (
    "UPDATE bookings SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = now(),"
    " payment_status = CASE WHEN fee.open > 0 THEN 'due' ELSE payment_status END,"
    " balance_due_cents = CASE WHEN fee.open > 0 THEN fee.open ELSE balance_due_cents END,"
    " paid_external_at = CASE WHEN fee.open > 0 THEN NULL ELSE paid_external_at END"
    " FROM (SELECT $2::int - COALESCE(sum(x.amount_cents), 0)::int AS open FROM outside_receipts x WHERE x.booking_id = $1 AND x.amount_cents > 0"
    " AND NOT EXISTS (SELECT 1 FROM outside_receipts y WHERE y.reverses_id = x.id)) fee WHERE id = $1"
)

DENY_REGISTRATION = (
    "UPDATE event_registrations SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = now(),"
    " billed_day_ids = NULL, billed_late_day_ids = NULL, billed_day_starts = NULL, billed_late_day_starts = NULL WHERE id = $1"
)

CONSUME_BOOKING = (
    "UPDATE bookings SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0,"
    " balance_due_cents = CASE WHEN status IN ('confirmed', 'attended') AND $2 > 0 AND $2 < COALESCE(balance_due_cents, price_cents)"
    " THEN COALESCE(balance_due_cents, price_cents) - $2 ELSE NULL END,"
    " payment_status = CASE WHEN $2 > 0 AND NOT (status IN ('confirmed', 'attended') AND $2 < COALESCE(balance_due_cents, price_cents))"
    " THEN 'paid_external' ELSE payment_status END,"
    " paid_external_at = CASE WHEN $2 > 0 THEN now() ELSE paid_external_at END WHERE id = $1"
)

CONSUME_REGISTRATION = (
    "UPDATE event_registrations r SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0,"
    " paid_external_cents = r.paid_external_cents + x.cents, balance_due_cents = CASE WHEN x.owed > x.cents THEN x.owed - x.cents END,"
    " payment_status = CASE WHEN x.owed <= x.cents AND $2::int > 0 THEN 'paid_external' ELSE r.payment_status END"
    f" FROM (SELECT r.id, LEAST($2::int, GREATEST(m.got - m.gone - r.paid_external_cents, $3::int, 0)) AS cents, CASE WHEN {REG_OWED_SQL}"
    " THEN COALESCE(r.balance_due_cents, r.price_cents) ELSE 0 END AS owed FROM event_registrations r"
    f" CROSS JOIN LATERAL ({in_and_out_sql('r.id')}) m WHERE r.id = $1) x WHERE r.id = x.id"
)

ASKED_BEFORE = (
    "SELECT 1 FROM claim_checks c LEFT JOIN bookings b ON b.id = c.booking_id LEFT JOIN event_registrations r ON r.id = c.registration_id"
    " WHERE c.provider_id = $1 AND (b.order_id = $2 OR r.order_id = $2 OR r.id = $3)"
    f" AND ((c.answered_at IS NULL AND ({ON_THE_BILL} OR r.id = $3)) OR (c.got AND c.claimed_at = date_trunc('milliseconds', r.sent_at) AND {REG_OWED_SQL})) LIMIT 1"
)

GIVEN_YES = (
    "SELECT x.id, c.claimed_at AS at FROM claim_checks c JOIN __t__ x ON x.id = c.__col__ WHERE c.provider_id = $1 AND c.__col__ = ANY($2) AND c.got"
    " AND c.claimed_at IS DISTINCT FROM date_trunc('milliseconds', x.sent_at)"
    " AND NOT EXISTS (SELECT 1 FROM claim_checks n WHERE n.__col__ = x.id AND n.answered_at IS NULL AND n.claimed_at = c.claimed_at)"
)

ANSWERED_REPORTS = " UNION ALL ".join(
    GIVEN_YES.replace("__t__", table).replace("__col__", column) for table, column in (("event_registrations", "registration_id"), ("bookings", "booking_id"))
)

SIGNUP_OWED = (
    f"SELECT CASE WHEN {REG_OWED_SQL} THEN COALESCE(r.balance_due_cents, r.price_cents) ELSE 0 END AS cents FROM event_registrations r WHERE r.id = $1"
)


def open_target_sql(column: str) -> str:
    return OPEN_FOR_TARGET.replace("__col__", column)


def any_target_sql(column: str) -> str:
    return ANY_FOR_TARGET.replace("__col__", column)


CANCELLED_BILLED_DAYS = (
    "SELECT d.id FROM event_days d JOIN event_registrations r ON r.id = $1 JOIN event_options o ON o.id = r.option_id"
    f" WHERE d.id = ANY(COALESCE(r.billed_day_ids, {reg_days_sql('r', 'o')})) AND d.status <> 'scheduled' ORDER BY d.starts_at, d.id"
)

CLAIM_BOOKINGS = (
    'SELECT b.id, b.provider_id AS "providerId", b.player_id AS "playerId", b.player_name AS "playerName",'
    ' b.booked_by_user_id AS "bookedByUserId", b.session_id AS "sessionId" FROM bookings b WHERE b.id = ANY($1)'
)

CLAIM_SESSIONS = (
    'SELECT s.id, s.provider_id AS "providerId", u.display_name AS "providerName", o.kind, o.title,'
    ' s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id'
    " JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id WHERE s.id = ANY($1)"
)

BILLED_DAY_PRICES = (
    'SELECT d.id, r.price_cents AS "price", r.per_day_cents AS "perDay" FROM event_days d'
    " JOIN event_registrations r ON r.id = $1 JOIN event_options o ON o.id = r.option_id"
    f" WHERE d.id = ANY(COALESCE(r.billed_day_ids, {reg_days_sql('r', 'o')})) ORDER BY d.starts_at, d.id"
)

REFUND_DUE_INSERT = (
    "INSERT INTO refunds_due (id, provider_id, __col__, amount_cents, method, reason, from_claim, day_id) VALUES ($1, $2, $3, $4, $5, $6, true, $7)"
)


def refund_due_sql(column: str) -> str:
    return REFUND_DUE_INSERT.replace("__col__", column)


CLAIM_STATE = f"""SELECT c.claim_cents - LEAST(c.claim_cents, (SELECT COALESCE(sum(o.amount_cents), 0) FROM outside_receipts o WHERE NOT c.got AND {LIVE}
       AND o.registration_id = c.registration_id AND o.created_at BETWEEN date_trunc('milliseconds', c.claimed_at) AND c.answered_at))::int AS "claimCents", c.back_cents AS "backCents", c.method, c.got, c.answered_at AS "answeredAt", c.provider_id AS "providerId", u.display_name AS coach
     FROM claim_checks c JOIN providers p ON p.id = c.provider_id JOIN users u ON u.id = p.user_id
     WHERE c.__col__ = $1 ORDER BY c.created_at DESC LIMIT 1"""


def claim_state_sql(column: str) -> str:
    return CLAIM_STATE.replace("__col__", column)
