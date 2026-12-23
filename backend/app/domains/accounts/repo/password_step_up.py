def load_user(lock: str) -> str:
    return f"SELECT password_hash AS hash, phone, phone_verified_at IS NOT NULL AS verified FROM users WHERE id = $1 FOR {lock}"


PRE_CHECK = "SELECT password_hash AS hash, phone, phone_verified_at IS NOT NULL AS verified FROM users WHERE id = $1"

LIVE_SESSION = "SELECT 1 FROM auth_sessions WHERE id = $1 AND revoked_at IS NULL AND (password_reset_until IS NULL OR password_reset_until <= now())"

WRITE_PROVEN = """INSERT INTO password_change_proofs (user_id, session_id, method, state, credential_stamp, phone, code_hash, proof_hash, attempts, weak_attempts, expires_at, resend_at, used_at, result_stamp, signed_out)
     VALUES ($1, $2, $3, 'proven', $4, $5, NULL, $6, 0, 0, $7, NULL, NULL, NULL, NULL)
     ON CONFLICT (user_id) DO UPDATE SET session_id = $2, method = $3, state = 'proven', credential_stamp = $4, phone = $5, code_hash = NULL, proof_hash = $6, attempts = 0, weak_attempts = 0,
       expires_at = $7, resend_at = NULL, used_at = NULL, result_stamp = NULL, signed_out = NULL, created_at = now()"""

ISSUE_PENDING = """INSERT INTO password_change_proofs (user_id, session_id, method, state, credential_stamp, phone, code_hash, proof_hash, attempts, weak_attempts, expires_at, resend_at)
       VALUES ($1, $2, 'sms', 'pending', $3, $4, $5, NULL, 0, 0, $6, $7)
       ON CONFLICT (user_id) DO UPDATE SET session_id = $2, method = 'sms', state = 'pending', credential_stamp = $3, phone = $4, code_hash = $5, proof_hash = NULL, attempts = 0, weak_attempts = 0,
         expires_at = $6, resend_at = $7, used_at = NULL, result_stamp = NULL, signed_out = NULL, created_at = now()"""

LOAD_PROOF = """SELECT state, method, session_id AS "sessionId", phone, credential_stamp AS stamp, code_hash AS "codeHash", proof_hash AS "proofHash", attempts, expires_at AS "expiresAt",
     used_at AS "usedAt", result_stamp AS "resultStamp", signed_out AS "signedOut"
   FROM password_change_proofs WHERE user_id = $1 FOR UPDATE"""

DELETE_PROOF = "DELETE FROM password_change_proofs WHERE user_id = $1"

DELETE_PENDING = "DELETE FROM password_change_proofs WHERE user_id = $1 AND state = 'pending'"

BUMP_ATTEMPTS = "UPDATE password_change_proofs SET attempts = $2 WHERE user_id = $1"

BUMP_WEAK = "UPDATE password_change_proofs SET weak_attempts = weak_attempts + 1 WHERE user_id = $1 AND proof_hash = $2 AND state = 'proven' RETURNING weak_attempts AS weak"

DELETE_WEAK = "DELETE FROM password_change_proofs WHERE user_id = $1 AND proof_hash = $2"

PRE_PROOF = """SELECT p.proof_hash AS "proofHash", p.session_id AS "sessionId", p.state, p.used_at AS "usedAt", p.result_stamp AS "resultStamp", u.password_hash AS hash
     FROM password_change_proofs p JOIN users u ON u.id = p.user_id WHERE p.user_id = $1"""

SET_PASSWORD = "UPDATE users SET password_hash = $2, password_set_at = now(), updated_at = now() WHERE id = $1"

REVOKE_OTHERS = "UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND id <> $2 RETURNING id"

DELETE_OTHER_DEVICES = "DELETE FROM devices WHERE user_id = $1 AND registration_session IS DISTINCT FROM $2"

DELETE_RESET_CODES = "DELETE FROM auth_codes WHERE phone = $1 AND purpose = 'resetPassword'"

MARK_USED = "UPDATE password_change_proofs SET state = 'used', used_at = now(), result_stamp = $2, signed_out = $3, code_hash = NULL WHERE user_id = $1"

SAVEPOINT_ADMISSION = "SAVEPOINT password_admission"

ROLLBACK_ADMISSION = "ROLLBACK TO SAVEPOINT password_admission"

RELEASE_ADMISSION = "RELEASE SAVEPOINT password_admission"
