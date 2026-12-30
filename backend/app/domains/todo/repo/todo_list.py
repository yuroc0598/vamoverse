from app.domains.accounts.repo.players import PLAYER_COLUMNS as _PLAYER_COLUMNS
from app.domains.accounts.repo.players import coach_adult_photo_sql, coach_connected_payer_photo_sql, coach_payer_photo_sql
from app.domains.bookings.repo.lesson_requests import ROW_COLUMNS as _ROW_COLUMNS
from app.domains.events.repo.coverage import LET_IN_LATE_SQL, reg_days_sql
from app.domains.schedule.repo.places import SESSION_PLACE

LESSON_ROWS_MANY = f"SELECT {_ROW_COLUMNS} FROM lesson_requests WHERE id = ANY($1)"
LESSON_PLAYERS_MANY = f"SELECT p.id, {_PLAYER_COLUMNS} FROM players p WHERE p.id = ANY($1)"
LESSON_USERS_MANY = 'SELECT u.id, u.display_name AS name, u.avatar_url AS "photoUrl" FROM users u WHERE u.id = ANY($1)'
LESSON_PHOTOS_MANY = (
    'SELECT p.id, u.avatar_url AS "photoUrl" FROM players p LEFT JOIN users u ON u.id = COALESCE(p.user_id, p.guardian_user_id) WHERE p.id = ANY($1)'
)
LESSON_TERMS_MANY = """SELECT id, user_id AS "userId", offers_coaching AS "offersCoaching", offers_hitting AS "offersHitting",
       private_minutes AS "privateMinutes", hitting_minutes AS "hittingMinutes", rate_private_cents AS "ratePrivate",
       rate_junior_private_cents AS "rateJuniorPrivate", rate_hitting_cents AS "rateHitting", safety_status AS safety, timezone
     FROM providers WHERE id = ANY($1)"""
LESSON_WAITING_MANY = """SELECT coach_provider_id AS pid, count(*)::int AS n FROM lesson_requests
     WHERE coach_provider_id = ANY($1) AND status = 'waitlisted' GROUP BY coach_provider_id"""
LESSON_PAIR_INVITES = """SELECT s.provider_id AS pid, b.player_id AS plid, b.id, b.created_at FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE s.provider_id = ANY($1) AND b.player_id = ANY($2) AND b.status = 'invited' AND s.status = 'scheduled' AND s.starts_at > now()
     ORDER BY b.created_at DESC"""
LESSON_PAIR_BOOKINGS = """SELECT s.provider_id AS pid, b.player_id AS plid, b.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", b.created_at
     FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.provider_id = ANY($1) AND b.player_id = ANY($2)
     AND b.status NOT IN ('cancelled','expired','declined','withdrawn','superseded') ORDER BY b.created_at"""
LESSON_BOOKINGS_MANY = 'SELECT b.id, b.session_id AS "sessionId", b.status FROM bookings b WHERE b.id = ANY($1)'
LESSON_SESSIONS_MANY = 'SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.location_name AS place FROM sessions s WHERE s.id = ANY($1)'
LESSON_REQUEST_FACTS = """SELECT r.id, r.kind, r.player_id AS "playerId", r.booked_by_user_id AS "bookedByUserId",
       r.coach_provider_id AS "coachProviderId", u.display_name AS asker, c.display_name AS coach,
       pr.user_id AS "coachUserId", p.display_name AS player, p.guardian_user_id AS "guardianUserId"
     FROM lesson_requests r JOIN users u ON u.id = r.booked_by_user_id JOIN providers pr ON pr.id = r.coach_provider_id
     JOIN users c ON c.id = pr.user_id LEFT JOIN players p ON p.id = r.player_id
     WHERE r.id = $1"""
LESSON_PROVIDER_TZ = "SELECT id, timezone FROM providers WHERE id = ANY($1)"
LESSON_ASKED_PHOTOS_MANY = """SELECT r.id, CASE WHEN EXISTS (SELECT 1 FROM clients pc WHERE pc.provider_id = r.coach_provider_id AND pc.player_id = r.player_id AND pc.status = 'active')
     AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = (SELECT cp.user_id FROM providers cp WHERE cp.id = r.coach_provider_id) AND ub.blocked_user_id = r.booked_by_user_id)
       OR (ub.blocker_user_id = r.booked_by_user_id AND ub.blocked_user_id = (SELECT cp.user_id FROM providers cp WHERE cp.id = r.coach_provider_id)))
     AND NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = r.coach_provider_id AND pb.user_id = r.booked_by_user_id)
     THEN (SELECT u.avatar_url FROM users u WHERE u.id = r.booked_by_user_id AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL)
     END AS "photoUrl"
     FROM lesson_requests r WHERE r.id = ANY($1)"""


MINE = (
    """SELECT b.id, b.status, b.player_name AS "playerName", b.offering_id AS "offeringId", b.player_id AS "playerId", o.kind, o.repeat_every_weeks AS "everyWeeks", (p.user_id = $1 OR (b.player_id IS NULL AND b.booked_by_user_id = $1)) AS self, o.title, u.display_name AS coach, u.avatar_url AS "coachPhoto", b.moved_from AS "movedFrom",
       b.moved_at AS "movedAt", b.move_court_at AS "moveCourtAt", b.move_time_at AS "moveTimeAt",
       s.starts_at AS "startsAt", o.timezone, (b.moved_at IS NOT NULL AND b.move_answered_at IS NULL) AS moved, b.offer_expires_at AS "offerUntil", b.price_cents AS "priceCents",
       """
    + SESSION_PLACE
    + """ AS "locationName"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     LEFT JOIN players p ON p.id = b.player_id LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id
     WHERE (b.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND s.status = 'scheduled'
       AND (s.starts_at > $2::timestamptz OR (b.status IN ('invited','offered') AND s.starts_at > $2::timestamptz - interval '7 days'))
       AND (b.status IN ('invited','offered') OR (b.status = 'confirmed' AND b.moved_at IS NOT NULL AND b.move_answered_at IS NULL))
     ORDER BY s.starts_at, b.created_at, b.player_name, b.id"""
)

OFFERED_SIGNUPS = f"""SELECT r.id, e.title, e.timezone, (SELECT min(d.starts_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "startsAt", r.offer_expires_at AS "offerUntil", {LET_IN_LATE_SQL} AS "letInLate"
     FROM event_registrations r JOIN events e ON e.id = r.event_id LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND r.status = 'offered'"""

INVITED_SIGNUPS = f"""SELECT r.id, r.event_id AS "eventId", r.option_id AS "optionId", e.title, r.player_name AS "playerName",
       (p.user_id = $1 OR (r.player_id IS NULL AND r.booked_by_user_id = $1)) AS self,
       u.display_name AS coach, u.avatar_url AS "coachPhoto", o.price_cents AS "priceCents", r.offer_expires_at AS "offerUntil",
       r.waitlisted_at IS NOT NULL AS waited, {LET_IN_LATE_SQL} AS "letInLate", e.location_name AS place,
       (SELECT min(d.starts_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "startsAt",
       (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "endsAt", e.timezone
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN providers pr ON pr.id = r.provider_id JOIN users u ON u.id = pr.user_id
     JOIN event_options o ON o.id = r.option_id
     LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND r.status = 'invited' AND e.status = 'published'
     ORDER BY r.created_at, r.player_name, r.id"""

LESSON_OPEN_IDS = """SELECT r.id, r.coach_provider_id AS "providerId", r.booked_by_user_id AS "bookedBy",
       (r.coach_provider_id = $2) AS "coachSide", r.created_at AS "createdAt"
     FROM lesson_requests r WHERE r.status = 'requested' AND (r.coach_provider_id = $2 OR r.booked_by_user_id = $1)
     ORDER BY r.created_at, r.id"""


PLAYER_REQUESTS = """SELECT b.id, b.status, b.player_name AS "playerName", b.player_id AS "playerId", o.kind,
       (p.user_id = $1 OR (b.player_id IS NULL AND b.booked_by_user_id = $1)) AS self, o.title,
       u.display_name AS coach, u.avatar_url AS "coachPhoto", s.starts_at AS "startsAt", o.timezone, s.price_cents AS "priceCents"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     LEFT JOIN players p ON p.id = b.player_id
     WHERE (b.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       AND b.status IN ('requested','waitlisted')
     ORDER BY s.starts_at, b.created_at, b.player_name, b.id"""

BOOKING_TITLES = "SELECT b.id, o.kind, o.title FROM bookings b JOIN offerings o ON o.id = b.offering_id WHERE b.id = ANY($1::text[])"

COACH_PHOTOS = """SELECT b.id, u.avatar_url AS photo FROM bookings b JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id WHERE b.id = ANY($1::text[])
     UNION ALL
     SELECT r.id, u.avatar_url AS photo FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id WHERE r.id = ANY($2::text[])"""

BOOKING_DAYS = 'SELECT b.id, s.starts_at AS "startsAt", o.timezone, o.kind FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id WHERE b.id = ANY($1::text[])'

CLAIM_NAMES = """SELECT player_name AS "playerName" FROM (
       SELECT id, player_name, order_position, created_at FROM bookings WHERE id = ANY($1::text[])
       UNION ALL SELECT id, player_name, order_position, created_at FROM event_registrations WHERE id = ANY($2::text[])
     ) paid ORDER BY order_position, created_at, id"""

CLAIM_REG_DAYS = f"""SELECT r.id, day AS "startsAt", e.timezone FROM event_registrations r JOIN events e ON e.id = r.event_id
     JOIN event_options o ON o.id = r.option_id,
     LATERAL (SELECT unnest(COALESCE(r.billed_day_starts, (SELECT COALESCE(array_agg(d.starts_at ORDER BY d.starts_at), '{{}}')
       FROM event_days d WHERE d.id = ANY({reg_days_sql("r", "o")}) AND d.status = 'scheduled'))) AS day) s
     WHERE r.id = ANY($1::text[]) ORDER BY day"""


def reg_all_days_sql() -> str:
    return f"""SELECT r.id, day AS day FROM event_registrations r JOIN events e ON e.id = r.event_id
     JOIN event_options o ON o.id = r.option_id,
     LATERAL (SELECT unnest(CASE WHEN r.billed_day_starts IS NOT NULL
       THEN (SELECT COALESCE(array_agg(((s AT TIME ZONE e.timezone)::date)::text ORDER BY s), '{{}}') FROM unnest(r.billed_day_starts) s)
       ELSE (SELECT COALESCE(array_agg(d.date::text ORDER BY d.starts_at), '{{}}')
         FROM event_days d WHERE d.id = ANY({reg_days_sql("r", "o")}) AND d.status = 'scheduled') END) AS day) s
     WHERE r.id = ANY($1::text[]) ORDER BY day"""


def payer_art(provider: str, p: str, payer: str) -> str:
    return f"COALESCE({coach_payer_photo_sql(provider, p, payer)}, {coach_connected_payer_photo_sql(provider, payer)})"


def payer_photos_sql() -> str:
    return f"""SELECT b.id, pu.id AS "payerId", {payer_art("b.provider_id", "p", "pu")} AS photo FROM bookings b JOIN users pu ON pu.id = b.booked_by_user_id LEFT JOIN players p ON p.id = b.player_id
     WHERE b.provider_id = $1 AND b.id = ANY($2::text[])
     UNION ALL
     SELECT r.id, pu.id AS "payerId", {payer_art("e.creator_provider_id", "p", "pu")} AS photo FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN users pu ON pu.id = r.booked_by_user_id LEFT JOIN players p ON p.id = r.player_id
     WHERE e.creator_provider_id = $1 AND r.id = ANY($3::text[])"""


REQUESTS = """SELECT b.id, b.player_name AS "playerName", {adult_photo} AS "photoUrl", o.title, s.starts_at AS "startsAt", o.timezone, o.kind, s.id AS "sessionId",
       (pr.offers_hitting AND o.kind = 'hitting' AND o.status = 'active' AND b.price_cents > 0 AND s.price_cents > 0) AS "messageableKind"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id LEFT JOIN players pl ON pl.id = b.player_id
     WHERE b.provider_id = $1 AND b.status = 'requested' AND s.status = 'scheduled' AND {future_where} ORDER BY s.starts_at, b.created_at, b.id"""

WAITING = """SELECT b.id, b.player_name AS "playerName", {adult_photo} AS "photoUrl", u.display_name AS "contactName", b.pay_method AS "payMethod", s.id AS "sessionId"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN users u ON u.id = b.booked_by_user_id LEFT JOIN players pl ON pl.id = b.player_id
     WHERE b.provider_id = $1 AND b.status = 'waitlisted' AND s.status = 'scheduled' AND {future_where} ORDER BY s.starts_at, b.waitlisted_at, b.created_at, b.id"""

ATTENDANCE_SESSION_ONE = (
    'SELECT s.id, o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, o.kind, ' + SESSION_PLACE + " AS place"
    " FROM sessions s JOIN offerings o ON o.id = s.offering_id LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id"
    " WHERE s.id = $1"
)

ENDED = (
    'SELECT s.id, o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, o.kind, ' + SESSION_PLACE + " AS place"
    " FROM sessions s JOIN offerings o ON o.id = s.offering_id LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id"
    " WHERE s.provider_id = $1 AND s.status = 'scheduled' AND {ended_where}"
    " AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status = 'confirmed') ORDER BY s.starts_at, s.created_at, s.id"
)

REMINDER_SENT = """SELECT 1 FROM payment_reminders r WHERE r.kind = 'manual' AND NOT r.skipped AND r.sent_at > now() - interval '1 day'
          AND (r.booking_id = ANY($1::text[]) OR r.registration_id = ANY($2::text[])) LIMIT 1"""


def requests_sql(at: str | None) -> str:
    return REQUESTS.format(adult_photo=coach_adult_photo_sql("pr.id", "pl"), future_where=future_where(at))


def waiting_sql(at: str | None) -> str:
    return WAITING.format(adult_photo=coach_adult_photo_sql("b.provider_id", "pl"), future_where=future_where(at))


def ended_sql(at: str | None) -> str:
    return ENDED.format(ended_where=ended_where(at))


def future_where(at: str | None) -> str:
    return "s.starts_at > now()" if at is None else "s.starts_at > COALESCE($2::timestamptz, now())"


def ended_where(at: str | None) -> str:
    if at is None:
        return "s.ends_at < now() AND s.ends_at > now() - interval '7 days'"
    return "s.ends_at < COALESCE($2::timestamptz, now()) AND s.ends_at > COALESCE($2::timestamptz, now()) - interval '7 days'"
