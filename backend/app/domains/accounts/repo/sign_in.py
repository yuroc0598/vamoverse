ACCOUNT_BY_PHONE = "SELECT id, password_hash AS hash FROM users WHERE phone = $1 AND phone_verified_at IS NOT NULL"

USER_CREDENTIALS = "SELECT password_hash AS hash, phone FROM users WHERE id = $1"

SET_USER_PASSWORD = "UPDATE users SET password_hash = $2, password_set_at = now(), updated_at = now() WHERE id = $1"

DEV_USER = 'SELECT phone, phone_verified_at IS NOT NULL AS verified, password_hash IS NOT NULL AS "hasPassword" FROM users WHERE id = $1'

PHONE_FREE = "SELECT 1 FROM users WHERE phone = $1 AND id <> $2"

DEV_SET_CREDENTIALS = """UPDATE users SET phone = COALESCE($2, phone), phone_verified_at = COALESCE(phone_verified_at, now()), password_set_at = COALESCE(password_set_at, now()),
       password_hash = COALESCE(password_hash, $3), updated_at = now() WHERE id = $1"""

DEV_SET_TIER = """UPDATE players p SET tier = 'intermediate', updated_at = now() FROM users u
     WHERE p.user_id = u.id AND u.id = $1 AND u.onboarded_at IS NOT NULL AND u.plays_tennis IS DISTINCT FROM false
       AND p.utr_singles IS NULL AND p.utr_doubles IS NULL AND p.ntrp IS NULL AND p.wtn IS NULL AND p.tier IS NULL"""

SIGNUP_NONCE_LOCK = "SELECT pg_advisory_xact_lock(hashtext($1))"

SIGNUP_RELEASE = (
    "UPDATE users SET phone = NULL, email = COALESCE(email, 'released+' || id || '@invalid'), updated_at = now() WHERE phone = $1 AND phone_verified_at IS NULL"
)
