from __future__ import annotations

GRANT_BY_CLIENT = (
    'SELECT client_id AS "clientId", client_name AS "clientName", scopes, roles'
    " FROM assistant_grants WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL"
)

LATEST_GRANT = (
    'SELECT client_id AS "clientId", client_name AS "clientName", scopes, roles'
    " FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NULL"
    " ORDER BY created_at DESC, client_id DESC LIMIT 1"
)

GRANT_KEY = 'SELECT client_id AS "clientId" FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC, client_id DESC LIMIT 1'

ANY_REVOKED_GRANT = "SELECT 1 AS one FROM assistant_grants WHERE user_id = $1 AND revoked_at IS NOT NULL LIMIT 1"

TOUCH_GRANT = "UPDATE assistant_grants SET last_used_at = now() WHERE user_id = $1 AND client_id = $2"

PROVIDER_FLAGS = "SELECT offers_coaching AS coaching, offers_hitting AS hitting FROM providers WHERE user_id = $1"

PROVIDER_FLAGS_BY_ID = "SELECT offers_coaching AS coaching, offers_hitting AS hitting FROM providers WHERE id = $1"

PLAYS_TENNIS = "SELECT plays_tennis AS plays FROM users WHERE id = $1"

GUARDIAN_KID = "SELECT 1 AS one FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL LIMIT 1"

PLAYER_FOR_ACTOR = 'SELECT guardian_user_id AS guardian, birth_date AS "birthDate", birth_year AS "birthYear" FROM players WHERE id = $1'

AUDIT_INSERT = (
    "INSERT INTO assistant_audit_log (id, grant_id, user_id, tool, command, input_hash, status, error_reason) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)"
)

ACCESS_SESSION = (
    'SELECT user_id AS "userId", access_expires_at AS "expiresAt" FROM auth_sessions'
    " WHERE access_hash = $1 AND revoked_at IS NULL AND access_expires_at > now()"
)

SEND_CAP_COUNT = (
    "SELECT count(*)::int AS n FROM assistant_audit_log"
    " WHERE user_id = $1 AND tool IN ('coach_message_send', 'hitter_message_send', 'player_message_send', 'parent_message_send')"
    " AND status = 'ok' AND created_at > now() - interval '1 day'"
)

WRITE_CAP_COUNT = (
    "SELECT count(*)::int AS n FROM assistant_audit_log WHERE user_id = $1 AND tool = $2 AND status = 'ok' AND created_at > now() - interval '1 hour'"
)

BOOKING_OWNER = 'SELECT booked_by_user_id AS "bookedBy", player_id AS "playerId" FROM bookings WHERE id = $1'

PARENT_BOOKING_PLAYER = 'SELECT player_id AS "playerId" FROM bookings WHERE id = $1'
