from app.domains.accounts.repo.players import coach_adult_photo_sql, coach_connected_payer_photo_sql, coach_payer_photo_sql
from app.domains.events.repo.coverage import reg_days_sql

MINE = """SELECT b.id, b.status, b.player_name AS "playerName", b.offering_id AS "offeringId", b.player_id AS "playerId", o.kind, o.repeat_every_weeks AS "everyWeeks", (p.user_id = $1 OR (b.player_id IS NULL AND b.booked_by_user_id = $1)) AS self, o.title, u.display_name AS coach, u.avatar_url AS "coachPhoto", b.moved_from AS "movedFrom",
       b.moved_at AS "movedAt", b.move_court_at AS "moveCourtAt", b.move_time_at AS "moveTimeAt",
       s.starts_at AS "startsAt", o.timezone, (b.moved_at IS NOT NULL AND b.move_answered_at IS NULL) AS moved, b.offer_expires_at AS "offerUntil",
       COALESCE(sc.name, c.name, o.location_name) AS "locationName"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     LEFT JOIN players p ON p.id = b.player_id LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id
     WHERE (b.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       AND (b.status IN ('invited','offered') OR (b.status = 'confirmed' AND b.moved_at IS NOT NULL AND b.move_answered_at IS NULL))
     ORDER BY s.starts_at, b.created_at, b.player_name, b.id"""

OFFERED_SIGNUPS = """SELECT r.id, e.title, e.timezone, (SELECT min(d.starts_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') AS "startsAt", r.offer_expires_at AS "offerUntil"
     FROM event_registrations r JOIN events e ON e.id = r.event_id LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND r.status = 'offered'"""

INVITED_SIGNUPS = """SELECT r.id, r.event_id AS "eventId", r.option_id AS "optionId", e.title, r.player_name AS "playerName",
       (p.user_id = $1 OR (r.player_id IS NULL AND r.booked_by_user_id = $1)) AS self,
       u.display_name AS coach, u.avatar_url AS "coachPhoto"
     FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN providers pr ON pr.id = r.provider_id JOIN users u ON u.id = pr.user_id
     LEFT JOIN players p ON p.id = r.player_id
     WHERE (r.booked_by_user_id = $1 OR p.guardian_user_id = $1) AND r.status = 'invited' AND e.status = 'published'
     ORDER BY r.created_at, r.player_name, r.id"""

BOOKING_TITLES = "SELECT b.id, o.kind, o.title FROM bookings b JOIN offerings o ON o.id = b.offering_id WHERE b.id = ANY($1::text[])"

COACH_PHOTOS = """SELECT b.id, u.avatar_url AS photo FROM bookings b JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id WHERE b.id = ANY($1::text[])
     UNION ALL
     SELECT r.id, u.avatar_url AS photo FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id WHERE r.id = ANY($2::text[])"""

BOOKING_DAYS = 'SELECT b.id, s.starts_at AS "startsAt", o.timezone FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id WHERE b.id = ANY($1::text[])'


def registration_days_sql() -> str:
    return f"""SELECT r.id, (SELECT min(d.date)::text FROM event_days d WHERE d.id = ANY({reg_days_sql("r", "o")}) AND d.status = 'scheduled') AS day
       FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE r.id = ANY($1::text[])"""


def payer_art(provider: str, p: str, payer: str) -> str:
    return f"COALESCE({coach_payer_photo_sql(provider, p, payer)}, {coach_connected_payer_photo_sql(provider, payer)})"


def payer_photos_sql() -> str:
    return f"""SELECT b.id, pu.id AS "payerId", {payer_art("b.provider_id", "p", "pu")} AS photo FROM bookings b JOIN users pu ON pu.id = b.booked_by_user_id LEFT JOIN players p ON p.id = b.player_id
     WHERE b.provider_id = $1 AND b.id = ANY($2::text[])
     UNION ALL
     SELECT r.id, pu.id AS "payerId", {payer_art("e.creator_provider_id", "p", "pu")} AS photo FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN users pu ON pu.id = r.booked_by_user_id LEFT JOIN players p ON p.id = r.player_id
     WHERE e.creator_provider_id = $1 AND r.id = ANY($3::text[])"""


REQUESTS = """SELECT b.id, b.player_name AS "playerName", {adult_photo} AS "photoUrl", o.title, s.starts_at AS "startsAt", o.timezone, s.id AS "sessionId",
       (pr.offers_hitting AND o.kind = 'hitting' AND o.status = 'active' AND b.price_cents > 0 AND s.price_cents > 0) AS "messageableKind"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id LEFT JOIN players pl ON pl.id = b.player_id
     WHERE b.provider_id = $1 AND b.status = 'requested' AND s.status = 'scheduled' AND {future_where} ORDER BY s.starts_at, b.created_at, b.id"""

WAITING = """SELECT b.id, b.player_name AS "playerName", {adult_photo} AS "photoUrl", u.display_name AS "contactName", b.pay_method AS "payMethod", s.id AS "sessionId"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN users u ON u.id = b.booked_by_user_id LEFT JOIN players pl ON pl.id = b.player_id
     WHERE b.provider_id = $1 AND b.status = 'waitlisted' AND s.status = 'scheduled' AND {future_where} ORDER BY s.starts_at, b.waitlisted_at, b.created_at, b.id"""

ENDED = """SELECT s.id, o.title, s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE s.provider_id = $1 AND s.status = 'scheduled' AND {ended_where}
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status = 'confirmed') ORDER BY s.starts_at, s.created_at, s.id"""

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
