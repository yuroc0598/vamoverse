from __future__ import annotations

PLAYER_BY_PHONE_SQL = "SELECT p.id FROM users u JOIN players p ON p.user_id = u.id WHERE u.phone = $1 AND u.phone_verified_at IS NOT NULL"

OWN_NUMBER_SQL = "SELECT 1 FROM users WHERE id = $1 AND phone = $2"

PENDING_INVITE_SQL = "SELECT id FROM client_invites WHERE provider_id = $1 AND phone = $2 AND status = 'pending'"

PRIOR_PHONE_SQL = "SELECT invite_id AS id FROM offering_phone_invites WHERE offering_id = $1"

PRIOR_SESSION_PHONE_SQL = "SELECT invite_id AS id FROM session_phone_invites WHERE session_id = $1"

INSERT_CLIENT_INVITE_SQL = "INSERT INTO client_invites (id, provider_id, name, phone) VALUES ($1, $2, $3, $4)"

INSERT_PHONE_INVITE_SQL = "INSERT INTO offering_phone_invites (offering_id, invite_id, delivered_at) VALUES ($1, $2, CASE WHEN $3 THEN now() END)"

INSERT_SESSION_PHONE_INVITE_SQL = "INSERT INTO session_phone_invites (session_id, invite_id, delivered_at) VALUES ($1, $2, CASE WHEN $3 THEN now() END)"

TEXT_INVITE_SQL = """SELECT i.provider_id AS "providerId", i.phone, i.name, u.display_name AS coach, pr.slug, pr.invite_code AS code,
       (SELECT t.texted_at FROM invite_texts t WHERE t.provider_id = i.provider_id AND t.phone = i.phone) AS "lastTexted"
     FROM client_invites i JOIN providers pr ON pr.id = i.provider_id JOIN users u ON u.id = pr.user_id WHERE i.id = $1 AND i.status = 'pending' """

CLAIM_TEXT_SQL = """INSERT INTO invite_texts (provider_id, phone) VALUES ($1, $2)
     ON CONFLICT (provider_id, phone) DO UPDATE SET texted_at = now() WHERE invite_texts.texted_at <= now() - make_interval(days => $3) RETURNING phone"""

QUEUE_TEXT_SQL = """INSERT INTO invite_text_queue (provider_id, phone, body, prev_texted_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (provider_id, phone) DO UPDATE SET body = EXCLUDED.body, prev_texted_at = EXCLUDED.prev_texted_at, attempts = 0, next_attempt_at = now(), last_error = NULL"""

DELIVER_WAITING_SQL = """UPDATE offering_phone_invites w SET delivered_at = now() FROM offerings o, client_invites i, users u
     WHERE w.invite_id = ANY($1::text[]) AND w.delivered_at IS NULL AND o.id = w.offering_id AND o.provider_id = $2
       AND i.id = w.invite_id AND u.id = $3 AND u.phone_verified_at IS NOT NULL AND u.phone = i.phone RETURNING w.offering_id AS "offeringId" """

DELIVER_SESSION_WAITING_SQL = """UPDATE session_phone_invites w SET delivered_at = now() FROM sessions s, offerings o, client_invites i, users u
     WHERE w.invite_id = ANY($1::text[]) AND w.delivered_at IS NULL AND s.id = w.session_id AND o.id = s.offering_id AND o.provider_id = $2
       AND i.id = w.invite_id AND u.id = $3 AND u.phone_verified_at IS NOT NULL AND u.phone = i.phone
       AND s.status = 'scheduled' AND s.starts_at > $4::timestamptz RETURNING w.session_id AS "sessionId", o.id AS "offeringId" """

SELF_PLAYER_SQL = "SELECT id FROM players WHERE user_id = $1"

OFFERING_SESSION_IDS_SQL = "SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz ORDER BY starts_at"
