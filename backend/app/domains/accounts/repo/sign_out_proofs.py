LOCK = "SELECT pg_advisory_xact_lock(hashtext($1))"

LIVE_SESSION = "SELECT refresh_expires_at AS \"refreshExpiresAt\" FROM auth_sessions WHERE id = $1 AND user_id = $2 AND kind = 'app' AND revoked_at IS NULL AND refresh_expires_at > now()"

INSERT_PROOF = "INSERT INTO sign_out_proofs (id, session_id, user_id, secret_hash, device_registration, expires_at) VALUES ($1, $2, $3, $4, $5, $6)"

PRUNE_SESSION_PROOFS = "DELETE FROM sign_out_proofs WHERE session_id = $1 AND id NOT IN (SELECT id FROM sign_out_proofs WHERE session_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2)"

FIND_PROOF = """SELECT secret_hash AS "secretHash", session_id AS "sessionId", user_id AS "userId", device_registration AS registration,
         expires_at <= now() AS expired, used_at IS NOT NULL AS used FROM sign_out_proofs WHERE id = $1 FOR UPDATE"""

LOCK_SESSION = "SELECT 1 FROM auth_sessions WHERE id = $1 AND user_id = $2 FOR UPDATE"

REVOKE_SESSION = "UPDATE auth_sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL"

DELETE_DEVICE = "DELETE FROM devices WHERE registration = $1 AND user_id = $2"

MARK_USED = "UPDATE sign_out_proofs SET used_at = now() WHERE id = $1"

PRUNE = "DELETE FROM sign_out_proofs WHERE expires_at < now() - interval '1 day' OR used_at < now() - interval '1 day' RETURNING id"
