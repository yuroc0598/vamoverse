from __future__ import annotations

HELD_EXISTS = (
    "SELECT 1 FROM bookings WHERE (status = 'held' AND hold_expires_at < now()) OR (status IN ('offered','invited') AND offer_expires_at < now()) LIMIT 1"
)

SIGNUP_EXISTS = (
    "SELECT 1 FROM event_registrations WHERE (status = 'held' AND hold_expires_at < $1::timestamptz)"
    " OR (status IN ('offered','invited') AND offer_expires_at < $1::timestamptz) LIMIT 1"
)
