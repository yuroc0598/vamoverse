from app.domains.schedule.repo.places import SESSION_PLACE

UPCOMING = (
    """SELECT b.id AS "bookingId", b.booked_by_user_id AS "userId", o.title, s.starts_at AS "startsAt", o.timezone,
       """
    + SESSION_PLACE
    + """ AS location, b.player_name AS "playerName",
       EXTRACT(EPOCH FROM (s.starts_at - $1::timestamptz)) / 3600 AS "hoursAway"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     LEFT JOIN courts c ON c.id = o.court_id LEFT JOIN courts sc ON sc.id = s.court_id
     WHERE b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > $1::timestamptz AND s.starts_at <= $1::timestamptz + interval '24 hours'"""
)
