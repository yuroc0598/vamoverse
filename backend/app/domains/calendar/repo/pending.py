SESSIONS_FOR_BOOKINGS = 'SELECT id, session_id AS "sessionId" FROM bookings WHERE id = ANY($1)'
