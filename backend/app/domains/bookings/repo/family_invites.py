from __future__ import annotations

KNOWN_CHILDREN = (
    'SELECT p.id AS "playerId", p.display_name AS name FROM players p'
    " WHERE p.guardian_user_id = $2 AND p.removed_at IS NULL"
    " AND (EXISTS (SELECT 1 FROM bookings b WHERE b.player_id = p.id AND b.provider_id = $1)"
    " OR EXISTS (SELECT 1 FROM event_registrations r WHERE r.player_id = p.id AND r.provider_id = $1))"
    " ORDER BY COALESCE(p.birth_year, EXTRACT(YEAR FROM p.birth_date)::int) NULLS LAST, p.birth_date NULLS LAST, p.display_name, p.id"
)
