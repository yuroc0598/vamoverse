from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.domains.coaches.types import WaitingRow

from app.core.db import Db


async def waiting(db: Db, provider_id: str, now: object) -> list[WaitingRow]:
    return await db.query(
        """SELECT * FROM (
       SELECT DISTINCT ON (b.session_id) b.id AS "bookingId", NULL::text AS "registrationId", b.session_id AS "sessionId", NULL::text AS "eventId", b.player_name AS "playerName", o.title, s.starts_at AS "startsAt", o.timezone
       FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
       WHERE b.provider_id = $1 AND b.status = 'waitlisted' AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       ORDER BY b.session_id, b.waitlisted_at, b.created_at, b.id) l
     UNION ALL
     SELECT * FROM (
       SELECT DISTINCT ON (r.option_id) NULL::text, r.id, NULL::text, e.id, r.player_name, e.title,
         (SELECT min(d.starts_at) FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled'), e.timezone
       FROM event_registrations r JOIN events e ON e.id = r.event_id
       WHERE e.creator_provider_id = $1 AND r.status = 'waitlisted' AND e.status = 'published'
         AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled' AND d.ends_at > $2::timestamptz)
       ORDER BY r.option_id, r.created_at, r.id) c
     ORDER BY 7, 1, 2""",
        [provider_id, now],
    )
