START_BY_REGISTRATION = """SELECT d.starts_at AS "startsAt" FROM event_registrations r JOIN events e ON e.id = r.event_id
       JOIN LATERAL (SELECT starts_at FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled' ORDER BY starts_at LIMIT 1) d ON true
       WHERE r.id = $1 AND r.booked_by_user_id = $2 AND r.status = 'confirmed' AND e.status = 'published'"""

START_BY_BOOKING = """SELECT s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id
       WHERE b.id = $1 AND b.booked_by_user_id = $2 AND b.status = 'confirmed' AND s.status = 'scheduled'"""
