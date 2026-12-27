WRITE_PROVEN = """INSERT INTO account_deletion_proofs (user_id, session_id, state, phone, code_hash, proof_hash, attempts, expires_at, resend_at)
     VALUES ($1, $2, 'proven', $3, NULL, $4, 0, $5, NULL)
     ON CONFLICT (user_id) DO UPDATE SET session_id = $2, state = 'proven', phone = $3, code_hash = NULL, proof_hash = $4, attempts = 0,
       expires_at = $5, resend_at = NULL, used_at = NULL, created_at = now()"""

ISSUE_PENDING = """INSERT INTO account_deletion_proofs (user_id, session_id, state, phone, code_hash, proof_hash, attempts, expires_at, resend_at)
       VALUES ($1, $2, 'pending', $3, $4, NULL, 0, $5, $6)
       ON CONFLICT (user_id) DO UPDATE SET session_id = $2, state = 'pending', phone = $3, code_hash = $4, proof_hash = NULL, attempts = 0,
         expires_at = $5, resend_at = $6, used_at = NULL, created_at = now()"""

LOAD_PROOF = """SELECT state, session_id AS "sessionId", phone, code_hash AS "codeHash", proof_hash AS "proofHash", attempts, expires_at AS "expiresAt",
     used_at AS "usedAt" FROM account_deletion_proofs WHERE user_id = $1 FOR UPDATE"""

DELETE_PROOF = "DELETE FROM account_deletion_proofs WHERE user_id = $1"

DELETE_PENDING = "DELETE FROM account_deletion_proofs WHERE user_id = $1 AND state = 'pending'"

BUMP_ATTEMPTS = "UPDATE account_deletion_proofs SET attempts = $2 WHERE user_id = $1"

PRE_PROOF = """SELECT p.proof_hash AS "proofHash", p.session_id AS "sessionId", p.state, p.used_at AS "usedAt"
     FROM account_deletion_proofs p WHERE p.user_id = $1"""

MARK_USED = "UPDATE account_deletion_proofs SET state = 'used', used_at = now(), code_hash = NULL WHERE user_id = $1"

SAVEPOINT_ADMISSION = "SAVEPOINT deletion_admission"

ROLLBACK_ADMISSION = "ROLLBACK TO SAVEPOINT deletion_admission"

RELEASE_ADMISSION = "RELEASE SAVEPOINT deletion_admission"
