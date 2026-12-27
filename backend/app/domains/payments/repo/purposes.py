ORDER_REGS = """SELECT r.id, r.player_id AS "playerId", r.player_name AS "playerName", r.price_cents AS "priceCents",
       COALESCE(r.day_ids, o.day_ids) AS "dayIds" FROM event_registrations r JOIN event_options o ON o.id = r.option_id
     WHERE r.order_id = $1 ORDER BY r.order_position, r.created_at, r.id"""

ORDER_BOOKINGS = """SELECT b.id, b.session_id AS "sessionId", b.player_id AS "playerId", b.player_name AS "playerName", b.price_cents AS "priceCents"
     FROM bookings b WHERE b.order_id = $1 ORDER BY b.order_position, b.created_at, b.id"""

REG_ONE = """SELECT r.id, r.event_id AS "eventId", r.player_id AS "playerId", r.player_name AS "playerName", r.price_cents AS "priceCents",
       COALESCE(r.day_ids, o.day_ids) AS "dayIds" FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE r.id = $1"""

BOOKING_ONE = """SELECT b.id, b.session_id AS "sessionId", b.player_id AS "playerId", b.player_name AS "playerName", b.price_cents AS "priceCents"
     FROM bookings b WHERE b.id = $1"""

SESSION_ONE = """SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, o.title
     FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1"""

DAYS_BY_IDS = """SELECT d.id, d.event_id AS "eventId", d.date::text AS day, d.starts_at AS "startsAt", d.ends_at AS "endsAt", d.status,
       COALESCE(dc.name, d.location_name, c.name, e.location_name) AS place
     FROM event_days d JOIN events e ON e.id = d.event_id LEFT JOIN courts c ON c.id = e.court_id LEFT JOIN courts dc ON dc.id = d.court_id
     WHERE d.id = ANY($1) ORDER BY d.date, d.starts_at, d.id"""

PAYMENT_TARGET = """SELECT id, booking_id AS "bookingId", registration_id AS "registrationId", order_id AS "orderId", amount_cents AS "amountCents"
     FROM payments WHERE id = $1"""

FREEZE_INSERT = """INSERT INTO payment_purposes (id, order_id, booking_id, registration_id, payment_id, purpose)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING id"""

GET_ORDER_REPORT = "SELECT purpose FROM payment_purposes WHERE order_id = $1 AND payment_id IS NULL"

GET_BOOKING_REPORT = "SELECT purpose FROM payment_purposes WHERE booking_id = $1 AND payment_id IS NULL"

GET_REG_REPORT = "SELECT purpose FROM payment_purposes WHERE registration_id = $1 AND payment_id IS NULL"

GET_PAYMENT = "SELECT purpose FROM payment_purposes WHERE payment_id = $1"
