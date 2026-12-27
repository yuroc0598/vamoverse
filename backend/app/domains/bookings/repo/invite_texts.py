from __future__ import annotations

from app.domains.bookings.repo.records import BOOKING_COLUMNS
from app.domains.payments.repo.direct import claim_columns
from app.shared.fees import processing_fee_sql

SERIES_SESSIONS = (
    'SELECT b.id, s.starts_at AS "startsAt",'
    ' COALESCE(b.price_cents, s.price_cents, 0)::int AS "priceCents"'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id"
    " WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status = $3"
    " AND s.status = 'scheduled' AND s.starts_at > $4::timestamptz"
    " ORDER BY s.starts_at, s.created_at, s.id"
)

SUGGESTED_SERIES = (
    "SELECT b.pay_method AS method FROM bookings b WHERE b.offering_id = $1 AND b.player_id = $2 AND b.pay_method IS NOT NULL AND b.id IS DISTINCT FROM $3"
)

SUGGESTED_USER = (
    "SELECT b.pay_method AS method FROM bookings b"
    " WHERE b.booked_by_user_id = $1 AND b.provider_id = $2 AND b.pay_method IS NOT NULL"
    " AND b.id IS DISTINCT FROM $3"
)

CHOSEN_TAIL = " ORDER BY b.updated_at DESC, b.id DESC LIMIT 5"

INVITE_WITHDRAWN = "SELECT invite_withdrawn AS w FROM bookings WHERE id = $1"

TOGETHER_CANCELLED = (
    'SELECT s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id'
    " WHERE b.offering_id = $1 AND b.player_id = $2"
    " AND b.status IN ('cancelled','late_cancelled')"
    " AND b.updated_at = (SELECT updated_at FROM bookings WHERE id = $3) ORDER BY s.starts_at"
)

CONFIRMED_GONE = (
    'SELECT DISTINCT s.starts_at AS "startsAt" FROM bookings b'
    " JOIN sessions s ON s.id = b.session_id"
    " WHERE b.offering_id = $1 AND b.player_id = $2"
    " AND (b.status IN ('cancelled','late_cancelled') OR s.status = 'cancelled')"
    " AND s.starts_at > $3 AND s.starts_at < $4"
    " AND NOT EXISTS (SELECT 1 FROM bookings x JOIN sessions y ON y.id = x.session_id"
    " WHERE x.offering_id = b.offering_id AND x.player_id = b.player_id"
    " AND x.status = 'confirmed' AND y.status = 'scheduled'"
    " AND (y.starts_at AT TIME ZONE $5)::date = (s.starts_at AT TIME ZONE $5)::date)"
    " ORDER BY 1"
)

CARD_PER_DATE = (
    "SELECT mine.id, bool_or(mine.payment_status IN ('charging','paid')) AS charged, sum(b.price_cents)::int AS \"priceCents\","
    f' sum(COALESCE(NULLIF(b.fee_share_cents, 0), {processing_fee_sql("b.price_cents")}))::int AS "feeCents"'
    " FROM bookings mine JOIN bookings b ON b.session_id = mine.session_id AND (b.id = mine.id OR b.order_id = mine.order_id)"
    " WHERE mine.id = ANY($1) AND b.status = 'confirmed' AND b.pay_method = 'card' AND b.payment_status IN ('due','charging','failed','paid')"
    " GROUP BY mine.id"
)


BOOKING_BY_ID = f"SELECT {BOOKING_COLUMNS}, {claim_columns('b')} FROM bookings b WHERE b.id = $1"


CHOSEN_STATUSES = "b.status NOT IN ('invited','offered','held','requested','waitlisted','expired','declined','withdrawn','superseded')"

SERIES_PLAYERS = (
    "SELECT p.id, split_part(p.display_name, ' ', 1) AS name, p.user_id AS \"userId\","
    " COALESCE(p.birth_year, EXTRACT(YEAR FROM p.birth_date)::int) AS birth"
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN players p ON p.id = b.player_id"
    " WHERE b.offering_id = $1 AND b.booked_by_user_id = $2 AND b.status = 'confirmed'"
    " AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz"
    " GROUP BY p.id ORDER BY birth NULLS LAST, p.display_name, p.id"
)

PLAYER_BIRTHS = "SELECT p.id, COALESCE(p.birth_year, EXTRACT(YEAR FROM p.birth_date)::int) AS birth FROM players p WHERE p.id = ANY($1::text[])"
