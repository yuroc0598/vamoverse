UNUSED_GRANT_TTL_HOURS = 24

LIVE_GRANT_SQL = f"revoked_at IS NULL AND (last_used_at IS NOT NULL OR created_at > now() - make_interval(hours => {UNUSED_GRANT_TTL_HOURS}))"

LIVE_CLIENT_IDS_SQL = 'SELECT client_id AS "clientId" FROM assistant_grants WHERE user_id = $1 AND ' + LIVE_GRANT_SQL

PENDING_SQL = 'SELECT family, scope, created_at AS "createdAt" FROM assistant_preapprovals\n     WHERE user_id = $1 AND used_at IS NULL AND expires_at > now()'

CURRENT_SCOPES_SQL = "SELECT scopes FROM assistant_grants WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL"

NARROW_SQL = "UPDATE assistant_grants SET scopes = $3 WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL"

GRANT_ROW_SQL = (
    'SELECT client_name AS "clientName", created_at AS "connectedAt", last_used_at AS "lastUsedAt"\n'
    "     FROM assistant_grants WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL"
)
