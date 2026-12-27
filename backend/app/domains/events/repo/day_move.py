from app.domains.bookings.repo.move_requests import CHANGE_COLUMNS as _MOVE_CHANGE_COLUMNS

SAME_CAMP_OVERLAP = """SELECT d.id, d.date::text AS date, d.starts_at AS "startsAt", d.ends_at AS "endsAt"
  FROM event_days d WHERE d.event_id = $1 AND d.id <> $2 AND d.status = 'scheduled' AND d.starts_at < $4 AND d.ends_at > $3
  ORDER BY d.starts_at, d.id LIMIT 1"""

PROVIDER_USER = "SELECT user_id FROM providers WHERE id = $1"

DAY_ROSTER = """SELECT r.id, r.player_id AS "playerId", r.player_name AS "playerName", r.booked_by_user_id AS "bookedByUserId",
  r.status, r.price_cents AS "priceCents", r.payment_status AS "paymentStatus", r.pay_method AS "payMethod", r.event_id AS "eventId", r.day_ids AS "dayIds"
  FROM event_registrations r JOIN event_options o ON o.id = r.option_id
  WHERE r.event_id = $1 AND $2 = ANY(COALESCE(r.day_ids, o.day_ids))
  AND r.status IN ('held', 'confirmed', 'offered') ORDER BY r.player_name, r.id"""

LOCK_EVENT_OF_DAY = "SELECT e.id FROM events e JOIN event_days d ON d.event_id = e.id WHERE d.id = $1 FOR UPDATE OF e"

LOCK_DAY = "SELECT * FROM event_days WHERE id = $1 FOR UPDATE"

LOCK_OPEN_FOR_DAY = (
    "SELECT c.id FROM move_changes c WHERE c.state = 'open' AND c.id IN (SELECT change_id FROM move_dates WHERE day_id = $1) ORDER BY c.id FOR UPDATE"
)

DAY_BY_ID = (
    'SELECT d.id, d.event_id AS "eventId", d.date::text AS date, d.starts_at AS "startsAt", d.ends_at AS "endsAt", d.status,'
    ' d.court_id AS "courtId", d.location_name AS "locationName" FROM event_days d WHERE d.id = $1'
)

DAY_WITH_EVENT = """SELECT d.id, d.event_id AS "eventId", d.date::text AS date, d.starts_at AS "startsAt", d.ends_at AS "endsAt", d.status,
  d.court_id AS "dayCourtId", d.location_name AS "dayPlace", e.title AS "eventTitle", e.kind AS "eventKind", e.timezone,
  e.creator_provider_id AS "providerId", e.court_id AS "eventCourtId", e.location_name AS "eventPlace"
  FROM event_days d JOIN events e ON e.id = d.event_id WHERE d.id = $1"""

REG_ON_DAY = """SELECT r.id, r.player_id AS "playerId", r.player_name AS "playerName", r.booked_by_user_id AS "bookedByUserId",
  r.status, r.price_cents AS "priceCents", r.payment_status AS "paymentStatus", r.pay_method AS "payMethod", r.move_off_change_id AS "moveOffChangeId", r.event_id AS "eventId"
  FROM event_registrations r JOIN event_options o ON o.id = r.option_id
  WHERE r.event_id = $1 AND $2 = ANY(COALESCE(r.day_ids, o.day_ids)) AND r.player_id = $3 AND r.status IN ('held', 'confirmed', 'offered')"""

REG_BY_PLAYER = """SELECT r.id, r.player_id AS "playerId", r.player_name AS "playerName", r.booked_by_user_id AS "bookedByUserId",
  r.status, r.price_cents AS "priceCents", r.payment_status AS "paymentStatus", r.pay_method AS "payMethod", r.move_off_change_id AS "moveOffChangeId",
  COALESCE(r.day_ids, o.day_ids) AS "dayIds", r.event_id AS "eventId"
  FROM event_registrations r JOIN event_options o ON o.id = r.option_id
  WHERE r.event_id = $1 AND r.player_id = $2 ORDER BY r.created_at DESC LIMIT 1"""

MARK_REG_OFF = "UPDATE event_registrations SET move_off_change_id = $2 WHERE id = $1"

UPDATE_DAY = (
    "UPDATE event_days d SET date = ($2::timestamptz AT TIME ZONE e.timezone)::date, starts_at = $2, ends_at = $3, court_id = $4, location_name = $5"
    " FROM events e WHERE d.id = $1 AND e.id = d.event_id"
)

MARK_DAY_MOVED = """UPDATE event_days SET moved_by_coach = true, moved_at = COALESCE(moved_at, now()),
  moved_from_start = COALESCE(moved_from_start, $2), moved_from_end = COALESCE(moved_from_end, $3),
  moved_from_place = COALESCE(moved_from_place, $4) WHERE id = $1"""

DAY_MOVED_INFO = """SELECT d.moved_by_coach AS "movedByCoach", d.moved_at AS "movedAt",
  d.moved_from_start AS "fromStartsAt", d.moved_from_end AS "fromEndsAt", d.moved_from_place AS "fromPlace",
  d.event_id AS "eventId", d.date::text AS date, d.starts_at AS "startsAt", e.timezone
  FROM event_days d JOIN events e ON e.id = d.event_id WHERE d.id = $1"""

FREE_BY_MOVE = """SELECT d.moved_by_coach AND NOT COALESCE(
    (SELECT c.applied_at < r.created_at OR a.answer IS NULL OR a.answer = 'yes'
      FROM move_dates md JOIN move_changes c ON c.id = md.change_id LEFT JOIN move_answers a ON a.change_id = c.id AND a.player_id = r.player_id
      WHERE md.day_id = d.id AND md.state = 'moved' AND c.applied_at IS NOT NULL ORDER BY c.applied_at DESC, c.id DESC LIMIT 1),
    d.moved_at < r.created_at) AS free
  FROM event_registrations r JOIN event_days d ON d.event_id = r.event_id WHERE r.id = $1 AND d.id = $2"""

SIBLING_STARTS = """SELECT d.starts_at AS "startsAt" FROM event_days d
  WHERE d.event_id = $1 AND d.date = $2 AND d.status = 'scheduled' ORDER BY d.starts_at, d.id"""

EVENT_TITLE = "SELECT title FROM events WHERE id = $1"

EVENT_PLACE = 'SELECT court_id AS "courtId", location_name AS "place" FROM events WHERE id = $1'

OWN_DAY = """SELECT d.id FROM event_days d JOIN events e ON e.id = d.event_id
  WHERE d.id = $1 AND d.event_id = $2 AND e.creator_provider_id = $3"""

NEWEST_OPEN_FOR_DAY = (
    f"SELECT {_MOVE_CHANGE_COLUMNS} FROM move_changes c JOIN move_dates d ON d.change_id = c.id"
    " WHERE d.day_id = $1 AND c.state = 'open' ORDER BY c.created_at DESC, c.id DESC LIMIT 1"
)

OPEN_ASKS_ON_DAYS = """SELECT c.id AS "changeId", d.day_id AS "dayId" FROM move_changes c
  JOIN move_dates d ON d.change_id = c.id AND d.state = 'open' JOIN event_days e ON e.id = d.day_id
  WHERE e.event_id = $1 AND c.state = 'open' AND ($2::text[] IS NULL OR d.day_id = ANY($2)) ORDER BY c.created_at, c.id, d.day_id"""

OPEN_DAY_ASKING = """SELECT 1 FROM move_dates md JOIN move_changes c ON c.id = md.change_id JOIN event_days d ON d.id = md.day_id
  WHERE d.event_id = $1 AND md.day_id <> $2 AND md.state = 'open' AND c.state = 'open' AND md.new_starts_at < $4 AND md.new_ends_at > $3 LIMIT 1"""
