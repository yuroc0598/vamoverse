from app.domains.payments.repo.claim_checks import CHECK_SELECT
from app.domains.payments.repo.receipts import LIVE_RECEIPTS
from app.domains.schedule.repo.places import SESSION_PLACE

RECORD_COMPLETION = """INSERT INTO todo_done (user_id, item_id, kind, title, context, detail, path, at, outcome, command)
         SELECT $1, x.item_id, x.kind, x.title, x.context, x.detail, x.path, x.at::timestamptz, x.outcome, $3
         FROM jsonb_to_recordset($2::jsonb) AS x(item_id text, kind text, title text, context text, detail text, path text, at text, outcome text)
         ON CONFLICT (user_id, item_id) DO UPDATE SET kind = EXCLUDED.kind, title = EXCLUDED.title, context = EXCLUDED.context, detail = EXCLUDED.detail,
           path = EXCLUDED.path, at = EXCLUDED.at, outcome = EXCLUDED.outcome, command = EXCLUDED.command, completed_at = now()"""

UPDATE_REPORTED_OUTCOME = "UPDATE todo_done SET outcome = $3, completed_at = now() WHERE user_id = $1 AND item_id = ANY($2)"

DELETE_DONE_ITEM = "DELETE FROM todo_done WHERE user_id = $1 AND item_id = $2"

PAID_AMOUNTS_BOOKINGS = 'SELECT id, booked_by_user_id AS "payerId", sent_cents AS "sentCents", price_cents AS "priceCents" FROM bookings WHERE id = ANY($1)'

PAID_AMOUNTS_REGS = (
    'SELECT id, booked_by_user_id AS "payerId", sent_cents AS "sentCents", price_cents AS "priceCents" FROM event_registrations WHERE id = ANY($1)'
)


def _still_reported(table: str) -> str:
    said = "to_char(w.sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')"
    return f"EXISTS (SELECT 1 FROM {table} w JOIN newest n ON n.payment = {said} WHERE w.id = ANY($1) AND w.not_received_at IS NULL)"


LAST_PAYMENT = f"""WITH got AS (
       SELECT provider_id, amount_cents, created_at, booking_id, registration_id,
         COALESCE(substr(claim_key, strpos(claim_key, ':') + 1), received_at::text) AS payment FROM outside_receipts
       WHERE (booking_id = ANY($1) OR registration_id = ANY($1)) AND {LIVE_RECEIPTS}
     ), newest AS (SELECT payment FROM got ORDER BY created_at DESC LIMIT 1)
     SELECT sum(g.amount_cents)::int AS cents, min(u.display_name) AS coach, min(COALESCE(b.booked_by_user_id, r.booked_by_user_id)) AS "payerId",
       array_agg(COALESCE(g.booking_id, g.registration_id)) AS items, {_still_reported("bookings")} OR {_still_reported("event_registrations")} AS waiting
     FROM got g JOIN newest n ON n.payment = g.payment JOIN providers p ON p.id = g.provider_id JOIN users u ON u.id = p.user_id
     LEFT JOIN bookings b ON b.id = g.booking_id LEFT JOIN event_registrations r ON r.id = g.registration_id"""

BILL_OF = """SELECT m.id FROM bookings b JOIN bookings m ON m.id = b.id OR m.order_id = b.order_id WHERE b.id = $1
     UNION ALL SELECT m.id FROM event_registrations r JOIN event_registrations m ON m.id = r.id OR m.order_id = r.order_id WHERE r.id = $1"""

SETTLE_PRE_STATUS = "SELECT id FROM bookings WHERE id = ANY($1) AND status = 'invited'"

SETTLE_PRE_OFFERED = "SELECT id FROM bookings WHERE id = ANY($1) AND status = 'offered'"

SETTLE_REG_STATUS = "SELECT id, status FROM event_registrations WHERE id = ANY($1)"

PENDING_INSERT = "INSERT INTO todo_pending_completions (id, user_id, name, data, cards) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)"

PENDING_CLAIM = """DELETE FROM todo_pending_completions WHERE id IN (
         SELECT id FROM todo_pending_completions WHERE user_id = $1 ORDER BY created_at, id LIMIT $2
       ) RETURNING id, name, data, cards"""

SETTLE_PAYMENTS = """SELECT payer_user_id AS "payerUserId", booking_id AS "bookingId", registration_id AS "registrationId",
         (amount_cents + processing_fee_cents) AS "amountCents" FROM payments WHERE id = $1 OR checkout_lead_id = $1"""

BOOKING_PLAYER = 'SELECT player_id AS "playerId" FROM bookings WHERE id = $1'

ANSWER_PLAYERS = 'SELECT id, display_name AS "displayName", user_id AS "userId" FROM players WHERE id = ANY($1)'

SESSION_KINDS = "SELECT s.id, o.kind FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = ANY($1)"

INVITE_END_BOOKING = (
    'SELECT b.id, b.player_name AS "playerName", b.booked_by_user_id AS "bookedBy",'
    ' s.id AS "sessionId", s.starts_at AS "startsAt", o.title, o.timezone, u.display_name AS "coachName", u.id AS "coachUserId",'
    ' (p.user_id IS NOT NULL AND p.user_id = b.booked_by_user_id) AS "self"'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id"
    " JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id"
    " LEFT JOIN players p ON p.id = b.player_id WHERE b.id = $1"
)
OFFER_END_BOOKING = (
    'SELECT b.id, b.booked_by_user_id AS "bookedBy", b.offer_expires_at AS "expiresAt",'
    ' s.starts_at AS "startsAt", o.title, o.timezone, u.display_name AS "coachName"'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id"
    " JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id WHERE b.id = $1"
)
OFFER_END_REG = (
    'SELECT r.id, r.booked_by_user_id AS "bookedBy", e.title, e.timezone,'
    " (SELECT min(d.starts_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS \"startsAt\""
    " FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.id = $1"
)

INVITE_END_REG = (
    'SELECT r.id, r.player_name AS "playerName", r.booked_by_user_id AS "bookedBy",'
    ' e.id AS "eventId", e.title, o.id AS "optionId", u.display_name AS "coachName", u.id AS "coachUserId",'
    ' (p.user_id IS NOT NULL AND p.user_id = r.booked_by_user_id) AS "self", r.waitlisted_at IS NOT NULL AS waited,'
    ' (SELECT count(*)::int FROM event_days d WHERE d.event_id = e.id) AS "dayCount"'
    " FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options o ON o.id = r.option_id"
    " JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id"
    " LEFT JOIN players p ON p.id = r.player_id WHERE r.id = $1"
)

BOOKING_OFFERING = 'SELECT offering_id AS "offeringId" FROM bookings WHERE id = $1'

SERIES_STARTS = 'SELECT s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = ANY($1)'

PENDING_MOVE_ROW = (
    """SELECT b.id, b.status, b.player_name AS "playerName", b.offering_id AS "offeringId", b.player_id AS "playerId", o.kind,
       (p.user_id = $2 OR (b.player_id IS NULL AND b.booked_by_user_id = $2)) AS self, o.title, u.display_name AS coach,
       u.avatar_url AS "coachPhoto", b.moved_from AS "movedFrom", b.moved_at AS "movedAt", b.move_court_at AS "moveCourtAt",
       b.move_time_at AS "moveTimeAt", s.starts_at AS "startsAt", o.timezone, b.offer_expires_at AS "offerUntil",
       """
    + SESSION_PLACE
    + """ AS "locationName"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     LEFT JOIN players p ON p.id = b.player_id LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id
     WHERE b.id = $1"""
)

PENDING_SESSION = (
    'SELECT s.id, o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, o.kind, ' + SESSION_PLACE + " AS place"
    " FROM sessions s JOIN offerings o ON o.id = s.offering_id LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id"
    " WHERE s.id = $1"
)

PENDING_SESSION_CHANGES = """SELECT DISTINCT d.change_id AS "changeId" FROM move_dates d JOIN bookings b ON b.session_id = d.session_id
     JOIN move_changes c ON c.id = d.change_id AND c.state = 'open' WHERE b.id = $1"""

PENDING_REG_BY_TRIPLE = """SELECT id, status FROM event_registrations WHERE event_id = $1 AND option_id = $2 AND player_id = $3
     ORDER BY created_at DESC, id DESC LIMIT 1"""

PAYER_NAME_OF = 'SELECT display_name AS "name" FROM users WHERE id = $1'


CHECK_BY_ID = f"{CHECK_SELECT} WHERE c.id = $1"

BOOKING_SESSION = 'SELECT session_id AS "sessionId" FROM bookings WHERE id = $1'
