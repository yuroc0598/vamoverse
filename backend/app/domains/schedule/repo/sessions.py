from __future__ import annotations

from app.domains.bookings.repo.status import SEAT_SQL


def session_select(seat_sql: str) -> str:
    return (
        """
  SELECT s.id, s.offering_id AS "offeringId", s.provider_id AS "providerId", pr.user_id AS "providerUserId", pr.slug AS "providerSlug",
    u.display_name AS "providerName", o.kind, o.title, o.description, o.discipline, o.audience, o.visibility,
    s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, s.capacity, s.price_cents AS "priceCents",
    o.pay_methods AS methods, o.card_timing AS "cardTiming", (pr.charges_enabled AND pr.stripe_account_id IS NOT NULL) AS "takesCards", o.accepts_credits AS "acceptsCredits", o.level_system AS "levelSystem",
    o.level_min AS "levelMin", o.level_max AS "levelMax", o.level_tiers AS "levelTiers", s.status, (o.repeat_weekdays IS NULL AND o.slots_per_day = 1) AS "oneTime", o.status AS "offeringStatus", s.starts_at <= now() AS started, s.cancel_reason AS "cancelReason",
    s.court_status AS "courtStatus", s.court_confirmation AS "courtConfirmation",
    s.court_id AS "courtId",
    COALESCE(sc.name, c.name, o.location_name) AS "locationName", COALESCE(sc.address, c.address) AS "locationAddress",
    concat_ws(' · ', sc.notes, c.notes, o.location_note) AS "locationNote", COALESCE(sc.booking_url, c.booking_url) AS "courtBookingUrl",
    CASE WHEN o.visibility = 'invite' THEN NULL ELSE COALESCE(sc.booking_note, c.booking_note) END AS "courtBookingNote", s.note,
    (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status IN """
        + seat_sql
        + """)::int AS "seatsTaken",
    (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'waitlisted')::int AS "waitlistCount",
    (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'requested')::int AS "requestedCount",
    (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'invited')::int AS "invitedCount",
    pr.cancel_window_hours AS "cancelWindowHours", pr.late_cancel_fee_pct AS "lateCancelFeePct", pr.no_show_fee_pct AS "noShowFeePct",
    NULL AS "eventId", NULL AS "optionId", NULL AS "eventTitle"
  FROM sessions s
  JOIN offerings o ON o.id = s.offering_id
  JOIN providers pr ON pr.id = s.provider_id
  JOIN users u ON u.id = pr.user_id
  LEFT JOIN courts c ON c.id = o.court_id
  LEFT JOIN courts sc ON sc.id = s.court_id"""
    )


SESSION_SELECT = session_select(SEAT_SQL)


def HOSTED_EVENT_DAY_SQL(provider_expr: str, start_expr: str, end_expr: str) -> str:
    return (
        """
  SELECT 1 FROM event_days d JOIN events e ON e.id = d.event_id
  JOIN event_hosts h ON h.event_id = e.id AND h.status = 'accepted' JOIN providers hp ON hp.user_id = h.user_id
  WHERE hp.id = """
        + provider_expr
        + " AND e.status = 'published' AND d.status = 'scheduled' AND d.starts_at < "
        + end_expr
        + " AND d.ends_at > "
        + start_expr
    )


def coach_free_sql(seat_sql: str, hosted_sql: str) -> str:
    return (
        """NOT (s.capacity = 1 AND EXISTS (
         SELECT 1 FROM sessions s2 JOIN bookings b2 ON b2.session_id = s2.id AND b2.status IN """
        + seat_sql
        + """
         WHERE s2.provider_id = s.provider_id AND s2.id <> s.id AND s2.status = 'scheduled'
           AND s2.starts_at < s.ends_at AND s2.ends_at > s.starts_at))
       AND NOT (s.capacity = 1 AND EXISTS ("""
        + hosted_sql
        + "))"
    )


COACH_FREE_SQL = coach_free_sql(SEAT_SQL, HOSTED_EVENT_DAY_SQL("s.provider_id", "s.starts_at", "s.ends_at"))

PROVIDER_RANGE_SQL = "WHERE s.provider_id = $1 AND s.starts_at >= $2 AND s.starts_at < $3 ORDER BY s.starts_at, s.id"

PROVIDER_TZ = "SELECT timezone AS tz FROM providers WHERE id = $1"

OFFERING_OPEN_SQL = "WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.ends_at > $2::timestamptz ORDER BY s.starts_at"

COACH_BUSY_SQL = "SELECT 1 FROM sessions s WHERE s.id = $1 AND "

PUBLIC_SQL = """WHERE s.provider_id = $1 AND s.status = 'scheduled' AND o.status = 'active' AND o.visibility = 'public'
       AND s.starts_at > $3::timestamptz AND s.starts_at < $3::timestamptz + make_interval(days => $2)"""

MY_STATES_SQL = """SELECT b.session_id AS "sessionId", b.status FROM bookings b LEFT JOIN players p ON p.id = b.player_id
     WHERE b.session_id = ANY($1::text[]) AND b.status IN ('held','confirmed','invited','waitlisted','offered','requested')
       AND (b.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)"""

MINE_NAMES_SQL = """SELECT b.session_id AS "sessionId", b.status, p.display_name AS name, (p.guardian_user_id = $2) AS guardian, (p.removed_at IS NOT NULL) AS removed
     FROM bookings b LEFT JOIN players p ON p.id = b.player_id
     WHERE b.session_id = ANY($1::text[]) AND b.status IN ('held','confirmed','invited','waitlisted','offered','requested')
       AND (b.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)"""

OFFERED_SESSIONS_SQL = """SELECT s.id, s.offering_id AS "offeringId", o.title, o.kind, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, s.status
     FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE s.provider_id = $1
       AND %s
     ORDER BY s.starts_at %s, s.id %s LIMIT 100"""

SOLO_PARTS_SQL = """SELECT DISTINCT ON (b.session_id) b.session_id AS "sessionId", b.id AS "bookingId", b.player_name AS name
     FROM bookings b WHERE b.session_id = ANY($1::text[]) AND b.status NOT IN ('cancelled', 'expired', 'declined')
     ORDER BY b.session_id, b.created_at DESC, b.id DESC"""

OFFERED_EVENTS_SQL = """SELECT e.id, e.title, CASE WHEN e.kind = 'match' THEN 'tournament' ELSE 'camp' END AS kind,
       COALESCE(min(d.starts_at) FILTER (WHERE d.status <> 'cancelled'), min(d.starts_at)) AS "startsAt",
       COALESCE(max(d.ends_at) FILTER (WHERE d.status <> 'cancelled'), max(d.ends_at)) AS "endsAt",
       e.timezone, e.status
     FROM events e JOIN event_days d ON d.event_id = e.id
     WHERE e.creator_provider_id = $1 AND e.status <> 'draft'
     GROUP BY e.id
     HAVING %s
     ORDER BY %s, e.id %s LIMIT 100"""
