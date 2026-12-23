from __future__ import annotations

PROVIDER_OFFERS_HITTING = (
    "SELECT 1 FROM providers pr JOIN users u ON u.id = pr.user_id AND u.deleted_at IS NULL WHERE pr.id = $1 AND pr.user_id = $2 AND pr.offers_hitting"
)

REACHABLE_ADULT = (
    "SELECT u.id FROM users u"
    " JOIN players p ON p.id = $2 AND p.removed_at IS NULL"
    " JOIN clients c ON c.provider_id = $3 AND c.player_id = p.id AND c.status = 'active'"
    " WHERE u.id = $1 AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL"
    " AND u.deleted_at IS NULL"
    " AND (p.user_id = u.id OR (p.guardian_user_id = u.id AND EXISTS ("
    " SELECT 1 FROM guardian_consents g WHERE g.player_id = p.id"
    " AND g.guardian_user_id = u.id AND g.revoked_at IS NULL)))"
)
