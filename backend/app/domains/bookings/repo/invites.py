from __future__ import annotations

from app.domains.bookings.repo.records import BOOKING_COLUMNS

REMIND_DUE = (
    f'SELECT {BOOKING_COLUMNS}, o.title, s.starts_at AS "startsAt", o.timezone FROM bookings b '
    "JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id "
    "WHERE b.status = 'invited' AND s.status = 'scheduled' AND b.offer_expires_at > $1 "
    "AND s.starts_at - make_interval(secs => $2 / 1000.0) <= $1 AND b.created_at <= s.starts_at - make_interval(secs => $2 / 1000.0) "
    "AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.dedupe_key = 'invite.reminder:' || b.id) LIMIT 500"
)

CONFIRMED_LEFT = """SELECT count(*)::int AS n, (SELECT display_name FROM users WHERE id = $3) AS payer FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status = 'invited' AND s.status = 'scheduled' AND s.starts_at > $4::timestamptz"""

INVITE_DONE = """SELECT s.starts_at AS "startsAt", o.timezone FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id
     WHERE (b.id = $1 OR (b.offering_id = $2 AND b.player_id = $3)) AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > $4::timestamptz ORDER BY s.starts_at, s.created_at, s.id"""

INVITE_LEFT = "SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status = 'invited' AND b.id <> $3 AND s.starts_at > $4::timestamptz LIMIT 1"

NOTICES_DONE_SINGLE = "UPDATE notifications SET body = $3 WHERE user_id = $1 AND kind = 'booking.invited' AND link LIKE $2"

NOTICES_DONE_SERIES = "UPDATE notifications SET body = $3 WHERE user_id = $1 AND kind IN ('booking.invited','session.moved') AND dedupe_key LIKE $2"

DECLINE_UPDATE = "UPDATE bookings SET status = 'declined', offer_expires_at = NULL, updated_at = now() WHERE id = $1"

INVITE_END_FACTS = 'SELECT invite_withdrawn AS "withdrawn", invite_end_reason AS "endReason" FROM bookings WHERE id = $1'

SERIES_IDS = """SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id
    WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status = 'invited' AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz ORDER BY s.starts_at, s.created_at, s.id"""

GHOST_LIVE_STATUSES = "('held','invited','confirmed','offered','attended','no_show','late_cancelled','waitlisted','requested')"


def ghost_exclude_sql(s: str) -> str:
    return (
        f"NOT ({s}.status = 'scheduled'"
        f" AND EXISTS (SELECT 1 FROM offerings o WHERE o.id = {s}.offering_id AND o.visibility = 'invite')"
        f" AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = {s}.id AND (b.status IN ('declined','expired')"
        f" OR (b.status = 'cancelled' AND b.invite_withdrawn)))"
        f" AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = {s}.id AND b.status IN {GHOST_LIVE_STATUSES})"
        f" AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = {s}.id AND b.status = 'cancelled'"
        " AND (b.payment_status <> 'none' OR b.paid_external_at IS NOT NULL OR b.sent_at IS NOT NULL))"
        f" AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = {s}.id AND b.status = 'cancelled' AND NOT b.invite_withdrawn)"
        f" AND NOT EXISTS (SELECT 1 FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE b.session_id = {s}.id"
        " AND p.status IN ('succeeded','partially_refunded','refunded')))"
    )
