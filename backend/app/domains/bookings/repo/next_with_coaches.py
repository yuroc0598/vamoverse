from __future__ import annotations

from app.domains.events.repo.coverage import reg_days_sql

NEXT_WITH_COACHES = (
    'SELECT x."providerId", x.ref, x."refId", x.kind, x.title, x."startsAt", x."playerId", x."playerName" FROM ('
    ' SELECT u."providerId", u.ref, u."refId", u.kind, u.title, u."startsAt", u."playerId", u."playerName",'
    ' ROW_NUMBER() OVER (PARTITION BY u."providerId" ORDER BY u."startsAt", u."refId") AS rn FROM ('
    ' SELECT b.provider_id AS "providerId", \'session\' AS ref, s.id AS "refId", o.kind, o.title, s.starts_at AS "startsAt",'
    ' b.player_id AS "playerId", b.player_name AS "playerName"'
    " FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id JOIN players p ON p.id = b.player_id"
    " WHERE b.provider_id = ANY($2) AND (p.user_id = $1 OR p.guardian_user_id = $1) AND p.removed_at IS NULL"
    " AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz"
    " UNION ALL"
    " SELECT r.provider_id, 'day', d.id, 'camp', e.title, d.starts_at, r.player_id, r.player_name"
    " FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_options eo ON eo.id = r.option_id"
    f" JOIN event_days d ON d.id = ANY({reg_days_sql('r', 'eo')}) JOIN players p ON p.id = r.player_id"
    " WHERE r.provider_id = ANY($2) AND (p.user_id = $1 OR p.guardian_user_id = $1) AND p.removed_at IS NULL"
    " AND r.status = 'confirmed' AND e.kind = 'camp' AND e.status = 'published' AND d.status = 'scheduled' AND d.starts_at > $3::timestamptz"
    ") u) x WHERE x.rn = 1"
)
