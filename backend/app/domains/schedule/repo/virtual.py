from __future__ import annotations

RELEASE_SQL = """UPDATE sessions s SET status = 'cancelled', cancel_reason = 'Open time released', updated_at = now()
     FROM offerings o
     WHERE o.id = s.offering_id AND o.provider_id = $1 AND o.booked_from_availability AND s.status = 'scheduled' AND s.starts_at > COALESCE($3::timestamptz, now())
       AND ($2::text IS NULL OR s.id = $2)
       AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status NOT IN ('cancelled','late_cancelled','expired','declined','withdrawn','superseded'))
     RETURNING s.offering_id AS "offeringId" """

ARCHIVE_EMPTY_SQL = """UPDATE offerings o SET status = 'archived'
       WHERE o.id = ANY($1::text[]) AND o.booked_from_availability AND o.status = 'active'
         AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled')"""
