def load_user(lock: str) -> str:
    return f"SELECT password_hash AS hash, phone, phone_verified_at IS NOT NULL AS verified FROM users WHERE id = $1 FOR {lock}"


PRE_CHECK = "SELECT password_hash AS hash, phone, phone_verified_at IS NOT NULL AS verified FROM users WHERE id = $1"

SESSION_PROOF = 'SELECT primary_proof_at AS "proofAt" FROM auth_sessions WHERE id = $1 AND revoked_at IS NULL AND (password_reset_until IS NULL OR password_reset_until <= now())'

OCCUPIED = "SELECT 1 FROM users WHERE phone = $1 AND id <> $2 LIMIT 1"

ISSUE_UPSERT = """INSERT INTO phone_change_challenges (user_id, session_id, from_phone, new_phone, reauth, proof_at, credential_stamp, code_hash, deliverable, expires_at, resend_at, attempts)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0)
     ON CONFLICT (user_id) DO UPDATE SET session_id = $2, from_phone = $3, new_phone = $4, reauth = $5, proof_at = $6, credential_stamp = $7, code_hash = $8,
       deliverable = $9, expires_at = $10, resend_at = $11, attempts = 0, created_at = now()"""

DELETE_CHALLENGE = "DELETE FROM phone_change_challenges WHERE user_id = $1"

CHALLENGE_RESEND = """SELECT session_id AS "sessionId", new_phone AS "newPhone", reauth, proof_at AS "proofAt", credential_stamp AS stamp, expires_at AS "expiresAt", resend_at AS "resendAt"
       FROM phone_change_challenges WHERE user_id = $1 FOR UPDATE"""

CHALLENGE_VERIFY = """SELECT session_id AS "sessionId", from_phone AS "fromPhone", new_phone AS "newPhone", reauth, proof_at AS "proofAt", credential_stamp AS stamp, code_hash AS "codeHash",
         deliverable, expires_at AS "expiresAt", resend_at AS "resendAt", attempts
       FROM phone_change_challenges WHERE user_id = $1 FOR UPDATE"""

BUMP_ATTEMPTS = "UPDATE phone_change_challenges SET attempts = $2 WHERE user_id = $1"

SWAP_PHONE = "UPDATE users SET phone = $2, phone_verified_at = now(), updated_at = now() WHERE id = $1 AND phone IS NOT DISTINCT FROM $3 RETURNING id"

EMAIL_OF = "SELECT email FROM users WHERE id = $1"

NOTICE_INSERT = "INSERT INTO phone_change_notices (id, user_id, prev_phone, prev_email, new_phone_last4, sms_status, email_status) VALUES ($1, $2, $3, $4, $5, 'pending', $6)"

REVOKE_OTHERS = "UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND id <> $2"

DELETE_OTHER_DEVICES = "DELETE FROM devices WHERE user_id = $1 AND registration_session IS DISTINCT FROM $2"

SAVEPOINT_ADMISSION = "SAVEPOINT change_admission"

ROLLBACK_ADMISSION = "ROLLBACK TO SAVEPOINT change_admission"

RELEASE_ADMISSION = "RELEASE SAVEPOINT change_admission"

SAVEPOINT_SWAP = "SAVEPOINT change_swap"

ROLLBACK_SWAP = "ROLLBACK TO SAVEPOINT change_swap"

RELEASE_SWAP = "RELEASE SAVEPOINT change_swap"
