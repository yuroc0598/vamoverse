CLAIM = """UPDATE phone_change_notices n SET attempts = n.attempts + 1, next_attempt_at = now() + interval '10 minutes'
     WHERE n.id IN (SELECT id FROM phone_change_notices WHERE (sms_status = 'pending' OR email_status = 'pending') AND next_attempt_at <= now()
                    ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING n.id, n.user_id AS "userId", n.prev_phone AS "prevPhone", n.prev_email AS "prevEmail", n.new_phone_last4 AS last4,
       n.sms_status AS "smsStatus", n.email_status AS "emailStatus", n.sms_charged AS "smsCharged", n.attempts"""

SMS_OFF = "UPDATE phone_change_notices SET sms_status = 'failed', sms_reason = 'delivery_off' WHERE id = $1"

SMS_BUDGET_OK = "UPDATE phone_change_notices SET sms_charged = true WHERE id = $1"

SMS_BUDGET_SKIP = "UPDATE phone_change_notices SET sms_charged = true, sms_status = 'skipped', sms_reason = 'budget' WHERE id = $1"

SMS_SENT = "UPDATE phone_change_notices SET sms_status = $2 WHERE id = $1"

EMAIL_SKIPPED = "UPDATE phone_change_notices SET email_status = 'skipped' WHERE id = $1"

EMAIL_SENT = "UPDATE phone_change_notices SET email_status = 'sent' WHERE id = $1"

FINISH = (
    "UPDATE phone_change_notices SET sms_status = $2, email_status = $3, last_error = $4, next_attempt_at = now() + make_interval(mins => $5) WHERE id = $1"
)

REDACT = "UPDATE phone_change_notices SET prev_email = NULL, prev_phone = $2, last_error = NULL WHERE id = $1"

PRUNE_NOTICES = "DELETE FROM phone_change_notices WHERE created_at < now() - interval '30 days' AND sms_status <> 'pending' AND email_status <> 'pending'"

PRUNE_CHALLENGES = "DELETE FROM phone_change_challenges WHERE expires_at < now() - interval '1 day'"
