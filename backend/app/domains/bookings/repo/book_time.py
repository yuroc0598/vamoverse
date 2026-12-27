from __future__ import annotations

GONE = "('cancelled','late_cancelled','expired','declined','withdrawn','superseded')"

PROVIDER_SLUG = "SELECT slug FROM providers WHERE id = $1"

PROVIDER_TIMEZONE = "SELECT timezone FROM providers WHERE id = $1"


def replay(gone: str) -> str:
    return (
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id"
        " JOIN offerings o ON o.id = s.offering_id"
        " WHERE o.provider_id = $1 AND o.booked_from_availability AND s.starts_at = $2"
        f" AND s.ends_at = $3 AND b.player_id = $4 AND b.status NOT IN {gone} LIMIT 1"
    )


MARK_BOOKED_FROM_AVAILABILITY = "UPDATE offerings SET booked_from_availability = true WHERE id = $1"

FIRST_SESSION_ID = "SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1"

ADVISORY_LOCK = "SELECT pg_advisory_xact_lock(hashtext($1))"

PENDING_CHECKOUT = "SELECT id FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'"
