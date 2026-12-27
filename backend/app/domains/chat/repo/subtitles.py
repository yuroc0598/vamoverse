GROUP_PRESENTATION = (
    'SELECT c.id, c.kind, c.session_id AS "sessionId", o.repeat_weekdays AS weekdays, o.start_time::text AS "startTime", o.timezone,\n'
    "       (SELECT min(s.starts_at) FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled') AS \"firstAt\",\n"
    '       s.starts_at AS "sessionAt",\n'
    "       COALESCE((SELECT min(d.date)::text FROM event_days d WHERE d.event_id = c.event_id AND d.status = 'scheduled'),"
    '       (SELECT min(d.date)::text FROM event_days d WHERE d.event_id = c.event_id)) AS "startDate",\n'
    "       COALESCE((SELECT max(d.date)::text FROM event_days d WHERE d.event_id = c.event_id AND d.status = 'scheduled'),"
    '       (SELECT max(d.date)::text FROM event_days d WHERE d.event_id = c.event_id)) AS "endDate",\n'
    "       (SELECT COALESCE(array_agg(d.date::text ORDER BY d.date), '{}') FROM event_days d WHERE d.event_id = c.event_id AND d.status = 'scheduled') AS \"dates\",\n"
    "       COALESCE(o.audience, e.audience) = 'juniors' OR (c.kind = 'group' AND EXISTS (SELECT 1 FROM student_group_members gm JOIN players p ON p.id "
    "= gm.player_id\n"
    "         WHERE gm.group_id = c.group_id AND p.guardian_user_id IS NOT NULL)) AS juniors,\n"
    "       CASE c.kind\n"
    "         WHEN 'offering' THEN CASE WHEN c.session_id IS NOT NULL\n"
    "           THEN (SELECT count(DISTINCT b.player_id) FROM bookings b WHERE b.session_id = c.session_id AND b.status = 'confirmed')\n"
    "           ELSE (SELECT count(DISTINCT b.player_id) FROM bookings b JOIN sessions s ON s.id = b.session_id\n"
    "             WHERE b.offering_id = o.id AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz) END\n"
    "         WHEN 'event' THEN (SELECT count(DISTINCT r.player_id) FROM event_registrations r WHERE r.event_id = c.event_id AND r.status = 'confirmed')\n"
    "         ELSE (SELECT count(*) FROM student_group_members gm WHERE gm.group_id = c.group_id) END::int AS people\n"
    "     FROM conversations c LEFT JOIN offerings o ON o.id = c.offering_id LEFT JOIN events e ON e.id = c.event_id\n"
    "       LEFT JOIN sessions s ON s.id = c.session_id\n"
    "     WHERE c.id = ANY($1::text[]) AND c.kind NOT IN ('direct', 'adult_group', 'pair')"
)
