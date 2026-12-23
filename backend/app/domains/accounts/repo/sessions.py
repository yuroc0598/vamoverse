FIND_BY_TOKEN = """
SELECT id, user_id AS "userId", kind, last_used_at < now() - $2 * interval '1 second' AS stale, password_reset_until > now() AS resetting
FROM auth_sessions WHERE access_hash = $1 AND revoked_at IS NULL AND access_expires_at > now()"""
REVOKE = "UPDATE auth_sessions SET revoked_at = now() WHERE id = $1"
TOUCH = """
UPDATE auth_sessions SET last_used_at = now(),
  access_expires_at = CASE WHEN kind = 'web' THEN LEAST($2, created_at + interval '90 days') ELSE access_expires_at END WHERE id = $1"""

CREATE_WEB = "INSERT INTO auth_sessions (id, user_id, kind, access_hash, access_expires_at, user_agent, password_reset_until, primary_proof_at) VALUES ($1, $2, 'web', $3, $4, $5, $6, $7)"

CREATE_APP = """INSERT INTO auth_sessions (id, user_id, kind, access_hash, access_expires_at, refresh_hash, refresh_expires_at, user_agent, password_reset_until, primary_proof_at)
     VALUES ($1, $2, 'app', $3, $4, $5, $6, $7, $8, $9)"""

ROTATE_SELECT = """SELECT user_id AS "userId", refresh_hash AS "refreshHash", prev_refresh_hash AS "prevHash",
         COALESCE(rotated_at > now() - $2 * interval '1 second', false) AS "inGrace"
       FROM auth_sessions WHERE id = $1 AND kind = 'app' AND revoked_at IS NULL AND refresh_expires_at > now() FOR UPDATE"""

ROTATE_UPDATE = """UPDATE auth_sessions SET access_hash = $2, access_expires_at = LEAST($3, created_at + interval '90 days'), prev_refresh_hash = refresh_hash, refresh_hash = $4,
         rotated_at = now(), refresh_expires_at = LEAST($5, created_at + interval '90 days'), last_used_at = now() WHERE id = $1 RETURNING access_expires_at AS "expiresAt"
"""

TAKE_RESET = "UPDATE auth_sessions SET password_reset_until = NULL WHERE access_hash = $1 AND password_reset_until > now() AND revoked_at IS NULL RETURNING id"

PRESENTED_REFRESH = """SELECT id, user_id AS "userId", revoked_at IS NOT NULL AS revoked FROM auth_sessions
       WHERE id = $1 AND (refresh_hash = $2 OR prev_refresh_hash = $2) FOR UPDATE"""

PRESENTED_ACCESS = 'SELECT id, user_id AS "userId", revoked_at IS NOT NULL AS revoked FROM auth_sessions WHERE access_hash = $1 FOR UPDATE'

REVOKE_SESSION = "UPDATE auth_sessions SET revoked_at = now() WHERE id = $1"

REVOKE_USER = "UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND access_hash IS DISTINCT FROM $2"

DELETE_USER_DEVICES = "DELETE FROM devices WHERE user_id = $1"

DELETE_SESSION_DEVICE = "DELETE FROM devices WHERE token = $1 AND user_id = $2 AND (registration_session = $3 OR registration_session IS NULL)"

RESETTING_ANY = "SELECT 1 FROM auth_sessions WHERE access_hash = $1 AND password_reset_until > now() AND revoked_at IS NULL"

REVOKE_ASSISTANT_GRANTS = "UPDATE assistant_grants SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING client_id"

DELETE_OAUTH_ACCESS = 'DELETE FROM "oauthAccessToken" WHERE "userId" = $1'

DELETE_OAUTH_REFRESH = 'DELETE FROM "oauthRefreshToken" WHERE "userId" = $1'

DELETE_OAUTH_CONSENT = 'DELETE FROM "oauthConsent" WHERE "userId" = $1'

PRUNE_SESSIONS = """DELETE FROM auth_sessions WHERE revoked_at < now() - interval '1 day'
       OR (kind = 'app' AND refresh_expires_at < now()) OR (kind = 'web' AND access_expires_at < now()) RETURNING id"""

PRUNE_CODES = "DELETE FROM auth_codes WHERE expires_at < now() - interval '1 day'"

PRUNE_PASSWORD_PROOFS = "DELETE FROM password_change_proofs WHERE expires_at < now() - interval '1 day'"

ADVISORY_LOCK = "SELECT pg_advisory_xact_lock(hashtext($1))"
