RETRY_AT = "SELECT window_start AS start FROM rate_limits WHERE key = $1"

ACCOUNT_FOR = 'SELECT id, password_set_at IS NOT NULL AS "hasPassword" FROM users WHERE phone = $1 AND phone_verified_at IS NOT NULL'

ISSUE_LIVE = 'SELECT resend_at AS "resendAt" FROM auth_codes WHERE phone = $1'

ISSUE_UPSERT = """INSERT INTO auth_codes (phone, purpose, code_hash, expires_at, resend_at, attempts, created_at) VALUES ($1, $2, $3, $4, $5, 0, now())
     ON CONFLICT (phone) DO UPDATE SET purpose = $2, code_hash = $3, expires_at = $4, resend_at = $5, attempts = 0, created_at = now()"""

INTENT_CLAIM = """UPDATE auth_codes SET attempts = attempts + 1 WHERE phone = $1 AND purpose = $3 AND attempts < $2 AND expires_at > now()
     RETURNING code_hash AS "codeHash", attempts"""

INTENT_ROW = "SELECT attempts FROM auth_codes WHERE phone = $1 AND purpose = $2"

INTENT_CONSUME = "DELETE FROM auth_codes WHERE phone = $1 AND attempts = $2 AND purpose = $3 RETURNING phone"

DELETE_CODES = "DELETE FROM auth_codes WHERE phone = $1"

CODE_CLAIM = """UPDATE auth_codes SET attempts = attempts + 1 WHERE phone = $1 AND attempts < $2 AND expires_at > now()
     RETURNING purpose, code_hash AS "codeHash", attempts"""

CODE_ROW = "SELECT attempts FROM auth_codes WHERE phone = $1"

CODE_CONSUME = "DELETE FROM auth_codes WHERE phone = $1 AND attempts = $2 RETURNING phone"

CODE_PURPOSE_ROW = "SELECT purpose FROM auth_codes WHERE phone = $1"

SIGNUP_TAKEN = "SELECT 1 FROM users WHERE phone = $1 AND phone_verified_at IS NOT NULL"
