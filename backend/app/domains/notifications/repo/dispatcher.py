CLAIM_DUE = """UPDATE notifications n SET attempts = attempts + 1, next_attempt_at = now() + interval '10 minutes'
     FROM users u
     WHERE n.id IN (SELECT id FROM notifications WHERE (email_status = 'pending' OR sms_status = 'pending' OR push_status = 'pending')
                      AND next_attempt_at <= now()
                    ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
       AND u.id = n.user_id
     RETURNING n.id, n.user_id AS "userId", n.kind, n.title, n.body, n.link, n.email_status AS "emailStatus", n.sms_status AS "smsStatus",
       n.push_status AS "pushStatus", n.attempts,
       u.email, CASE WHEN u.phone_verified_at IS NOT NULL THEN u.phone END AS phone, u.notify_email AS "notifyEmail", u.notify_sms AS "notifySms",
       u.notify_push AS "notifyPush", u.timezone, n.dedupe_key AS "dedupeKey", n.created_at AS "createdAt"
"""

FINISH = """UPDATE notifications SET email_status = $2, sms_status = $3, push_status = $4, last_error = $5,
         next_attempt_at = CASE WHEN $7::timestamptz IS NULL THEN now() + make_interval(mins => $6) ELSE $7::timestamptz END,
         attempts = attempts - $8 WHERE id = $1"""

CLAIM_INVITE_TEXTS = """UPDATE invite_text_queue q SET attempts = q.attempts + 1, next_attempt_at = now() + interval '10 minutes'
     WHERE (q.provider_id, q.phone) IN (SELECT provider_id, phone FROM invite_text_queue WHERE next_attempt_at <= now() ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING q.provider_id AS "providerId", q.phone, q.body, q.prev_texted_at AS "prevTextedAt", q.attempts"""

INVITE_RETRY = "UPDATE invite_text_queue SET last_error = $3, next_attempt_at = now() + make_interval(mins => $4) WHERE provider_id = $1 AND phone = $2"

DELETE_INVITE_QUEUE = "DELETE FROM invite_text_queue WHERE provider_id = $1 AND phone = $2"

RESTORE_INVITE_TEXT = "UPDATE invite_texts SET texted_at = $3 WHERE provider_id = $1 AND phone = $2"

DELETE_INVITE_TEXT = "DELETE FROM invite_texts WHERE provider_id = $1 AND phone = $2"
