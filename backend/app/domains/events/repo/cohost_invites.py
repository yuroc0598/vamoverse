CARDS_SQL = (
    'SELECT h.id AS "hostId", h.event_id AS "eventId", h.user_id AS "inviteeId",'
    ' h.invited_by_user_id AS "inviterId", h.status AS "hostStatus", h.ended_as AS "endedAs",'
    ' e.title, e.kind, e.status AS "eventStatus", e.timezone, COALESCE(c.name, e.location_name) AS "place",'
    ' u.display_name AS "inviterName", u.avatar_url AS "inviterPhoto",'
    ' v.id AS "inviteeUserId", v.display_name AS "inviteeName", v.avatar_url AS "inviteePhoto",'
    " COALESCE((SELECT json_agg(json_build_object('startsAt', d.starts_at, 'endsAt', d.ends_at) ORDER BY d.starts_at, d.id)"
    " FROM event_days d WHERE d.event_id = e.id), '[]') AS days"
    " FROM event_hosts h JOIN events e ON e.id = h.event_id LEFT JOIN courts c ON c.id = e.court_id LEFT JOIN users u ON u.id = h.invited_by_user_id"
    " LEFT JOIN users v ON v.id = h.user_id"
    " WHERE h.id = ANY($1::text[])"
)
