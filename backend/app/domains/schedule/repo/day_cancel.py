from __future__ import annotations

ADVISORY_LOCK = "SELECT pg_advisory_xact_lock(hashtext($1))"

DAY_SESSIONS_SQL = """SELECT s.id, o.title, s.starts_at AS "startsAt" FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.provider_id = $1 AND s.status = 'scheduled' AND s.starts_at >= $2 AND s.starts_at < $3 AND s.starts_at > $4::timestamptz ORDER BY s.starts_at, s.created_at, s.id"""

DAY_EVENT_DAYS_SQL = """SELECT d.id, d.event_id AS "eventId", e.title, d.starts_at AS "startsAt",
     (SELECT count(*)::int FROM event_days d2 WHERE d2.event_id = d.event_id AND (d2.starts_at, d2.id) <= (d.starts_at, d.id)) AS "dayNumber"
     FROM event_days d JOIN events e ON e.id = d.event_id
     JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.role = 'creator' AND h.status = 'accepted'
     WHERE e.status = 'published' AND d.status = 'scheduled' AND d.starts_at >= $2 AND d.starts_at < $3 AND d.starts_at > $4::timestamptz ORDER BY d.starts_at, d.id"""


def people_sql(reg_days: str) -> str:
    return (
        """SELECT key, payer, name, "bookingId", "registrationId", "sessionId", "dayIds" FROM (
       SELECT COALESCE(b.player_id, b.id) AS key, b.booked_by_user_id AS payer, b.player_name AS name, b.id AS "bookingId", NULL AS "registrationId", b.session_id AS "sessionId", NULL::text[] AS "dayIds", s.starts_at AS at, b.created_at AS made
       FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.session_id = ANY($1) AND b.status = ANY($3)
       UNION ALL
       SELECT COALESCE(r.player_id, r.id), r.booked_by_user_id, r.player_name, NULL, r.id, NULL, """
        + reg_days
        + """, (SELECT min(d.starts_at) FROM event_days d WHERE d.id = ANY($2) AND d.id = ANY("""
        + reg_days
        + """)), r.created_at
       FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE """
        + reg_days
        + """ && $2::text[] AND r.status IN ('held','confirmed','offered') AND NOT (r.status = 'held' AND r.hold_expires_at < $4::timestamptz) AND NOT (r.status = 'offered' AND r.offer_expires_at < $4::timestamptz)
     ) p ORDER BY at, made, "bookingId", "registrationId" """
    )


CARD_REFUNDS_SQL = """SELECT p.id AS "paymentId", COALESCE(b.player_name, r.player_name) AS name, COALESCE(b.booked_by_user_id, r.booked_by_user_id) AS payer, (p.refund_requested_cents + p.fee_refund_requested_cents)::int AS cents, p.registration_id IS NOT NULL AS camp
     FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN event_registrations r ON r.id = p.registration_id
     WHERE p.id = ANY($1) AND p.refund_requested_cents > 0 ORDER BY COALESCE(p.booking_id, p.registration_id), cents"""

PAY_REFUNDS_BEFORE_SQL = """SELECT p.id, (p.refund_requested_cents + p.fee_refund_requested_cents)::int AS cents FROM payments p
     WHERE p.booking_id = ANY($1) OR p.registration_id = ANY($2)"""

DIRECT_REFUNDS_SQL = """SELECT COALESCE(b.player_name, r.player_name) AS name, COALESCE(b.booked_by_user_id, r.booked_by_user_id) AS payer, x.method, x.cents
     FROM (SELECT booking_id, registration_id, method, amount_cents AS cents, id FROM refunds_due WHERE provider_id = $1 AND created_at = now()
           UNION ALL
           SELECT booking_id, registration_id, method, back_cents, id FROM claim_checks WHERE provider_id = $1 AND created_at = now() AND back_cents > 0) x
     LEFT JOIN bookings b ON b.id = x.booking_id LEFT JOIN event_registrations r ON r.id = x.registration_id
     WHERE x.booking_id = ANY($2) OR x.registration_id = ANY($3) ORDER BY COALESCE(x.booking_id, x.registration_id), x.method, x.cents"""
