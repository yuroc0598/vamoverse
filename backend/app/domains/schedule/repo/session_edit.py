from __future__ import annotations

OPEN_BOOKING_SQL = "SELECT 1 FROM bookings WHERE session_id = $1 AND status = ANY($2)"

EVENT_DAY_SQL = """SELECT d.id AS "dayId", e.id AS "eventId", e.title, e.description, e.audience, e.timezone,
       COALESCE(c.name, e.location_name) AS "locationName", c.address AS "locationAddress",
       NULLIF(concat_ws(' · ', c.notes, e.location_note), '') AS "locationNote",
       e.pay_methods AS methods, e.capacity, d.status AS "dayStatus", d.cancel_reason AS "cancelReason",
       d.starts_at AS "startsAt", d.ends_at AS "endsAt",
       pr.user_id AS "providerUserId", pr.slug AS "providerSlug", u.display_name AS "providerName",
       (SELECT count(*) FROM event_registrations r WHERE r.event_id = e.id AND r.status IN ('held','confirmed','offered','invited'))::int AS taken
     FROM event_days d JOIN events e ON e.id = d.event_id
     JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id
     LEFT JOIN courts c ON c.id = e.court_id
     WHERE d.id = $1 AND e.creator_provider_id = $2"""


INVITED_SQL = """SELECT b.session_id AS "sessionId", b.id AS "bookingId", b.player_name AS "playerName",
       p.guardian_user_id AS guardian, u.display_name AS booker
     FROM bookings b LEFT JOIN players p ON p.id = b.player_id JOIN users u ON u.id = b.booked_by_user_id
     WHERE b.session_id = ANY($1::text[]) AND b.status = 'invited'"""

PHONE_WAITING_SQL = """SELECT s.offering_id AS "offeringId", s.id AS "sessionId", s.starts_at AS "startsAt", i.phone, i.id AS "inviteId",
       false AS "sessionScoped"
     FROM sessions s JOIN offering_phone_invites w ON w.offering_id = s.offering_id
     JOIN client_invites i ON i.id = w.invite_id
     WHERE s.id = ANY($1::text[]) AND w.delivered_at IS NULL AND s.status = 'scheduled'
     UNION ALL
     SELECT s.offering_id AS "offeringId", s.id AS "sessionId", s.starts_at AS "startsAt", i.phone, i.id AS "inviteId",
       true AS "sessionScoped"
     FROM sessions s JOIN session_phone_invites w ON w.session_id = s.id
     JOIN client_invites i ON i.id = w.invite_id
     WHERE s.id = ANY($1::text[]) AND w.delivered_at IS NULL AND s.status = 'scheduled'
     ORDER BY "offeringId", "startsAt" """

PROVIDER_TZ_SQL = "SELECT timezone AS tz FROM providers WHERE id = $1"

LATER_TODAY_SQL = "SELECT 1 FROM sessions WHERE provider_id = $1 AND status = 'scheduled' AND starts_at > $3::timestamptz AND starts_at < $2 LIMIT 1"

DAY_IDS_SQL = "SELECT id FROM sessions WHERE provider_id = $1 AND status = 'scheduled' AND starts_at >= $2 AND starts_at < $3 AND starts_at > $4::timestamptz ORDER BY starts_at"

STOPPED_NAMES_SQL = "SELECT string_agg(player_name, ', ' ORDER BY created_at, id) AS names FROM bookings WHERE session_id = $1 AND status IN ('held','confirmed','offered','attended')"


CHANGE_COUNTS_SQL = """SELECT max(b.moved_at) AS rev,
       count(*) FILTER (WHERE b.moved_at IS NOT NULL AND b.move_answered_at IS NULL AND b.status = ANY($2))::int AS pending,
       count(*) FILTER (WHERE b.moved_at IS NOT NULL AND b.move_answered_at IS NOT NULL AND b.status = ANY($2))::int AS accepted,
       count(*) FILTER (WHERE b.move_declined_at IS NOT NULL)::int AS declined
     FROM bookings b WHERE b.session_id = $1 AND (b.moved_at IS NOT NULL OR b.move_declined_at IS NOT NULL)"""


def booked_series_sql(open_sql: str) -> str:
    return (
        """SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
     AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN """
        + open_sql
        + ") ORDER BY s.starts_at"
    )


UPDATE_SESSION_SQL = """UPDATE sessions SET original_starts_at = CASE WHEN starts_at <> $2 THEN COALESCE(original_starts_at, starts_at) ELSE original_starts_at END, starts_at = $2, ends_at = $3, capacity = COALESCE($4, capacity), price_cents = COALESCE($5, price_cents),
       note = CASE WHEN $6::boolean THEN $7 ELSE note END, court_status = COALESCE($8, court_status),
       court_confirmation = CASE WHEN $9::boolean THEN $10 ELSE court_confirmation END,
       court_id = CASE WHEN $11::boolean THEN $12 WHEN $13::boolean AND NOT $27::boolean THEN NULL ELSE court_id END,
       location_name = CASE WHEN $13::boolean THEN $14 WHEN $11::boolean THEN NULL ELSE location_name END, detached = true, updated_at = now(),
       level_system = CASE WHEN $15::boolean THEN $16 ELSE level_system END, level_min = CASE WHEN $17::boolean THEN $18 ELSE level_min END,
       level_max = CASE WHEN $19::boolean THEN $20 ELSE level_max END, level_tiers = CASE WHEN $21::boolean THEN $22 ELSE level_tiers END,
       age_min = CASE WHEN $23::boolean THEN $24 ELSE age_min END, age_max = CASE WHEN $25::boolean THEN $26 ELSE age_max END
     WHERE id = $1"""

OFFERING_STATE_SQL = 'SELECT repeat_weekdays AS "repeatWeekdays", court_id AS "courtId" FROM offerings WHERE id = $1'

FUTURE_COUNT_SQL = "SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz"

FUTURE_IDS_SQL = "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz ORDER BY starts_at"

CANCEL_FUTURE_SQL = """UPDATE sessions SET status = 'cancelled', series_cancel = true, updated_at = now()
           WHERE offering_id = $1 AND id <> $2 AND status = 'scheduled' AND starts_at > $3::timestamptz"""

CLEAR_REPEAT_SQL = "UPDATE offerings SET repeat_weekdays = NULL, updated_at = now() WHERE id = $1"

SET_WEEKLY_SQL = "UPDATE offerings SET repeat_weekdays = $2, repeat_every_weeks = 1, start_date = $3, start_time = $4, updated_at = now() WHERE id = $1"

SET_OFFERING_COURT_SQL = "UPDATE offerings SET court_id = $2, location_name = NULL, updated_at = now() WHERE id = $1"
SET_OFFERING_LOCATION_SQL = "UPDATE offerings SET location_name = $2, court_id = NULL, updated_at = now() WHERE id = $1"

REMOVE_FUTURE_SQL = """UPDATE sessions SET status = 'cancelled', series_cancel = true, updated_at = now()
     WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz"""

TAKEN_AT_SQL = "SELECT 1 FROM sessions WHERE offering_id = $1 AND starts_at = $2 AND id <> $3 AND status <> 'cancelled'"
