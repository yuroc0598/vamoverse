PUBLIC_PROFILE_SQL = (
    'SELECT u.id AS "userId", pr.id AS "providerId", pr.slug, pr.headline, pr.bio, u.display_name AS name, u.username, u.avatar_url AS "photoUrl",\n'
    '       pr.offers_coaching AS "offersCoaching", pr.offers_hitting AS "offersHitting",\n'
    '       CASE WHEN pr.id IS NOT NULL THEN COALESCE(pr.home_area, u.city) ELSE u.city END AS city, u.about_me AS "aboutMe",\n'
    '       pl.utr_singles AS "utrSingles", pl.utr_doubles AS "utrDoubles", pl.ntrp, pl.wtn, pl.utr_profile_id AS "utrProfileId", pl.tier\n'
    "     FROM users u LEFT JOIN providers pr ON pr.user_id = u.id LEFT JOIN players pl ON pl.user_id = u.id AND pl.guardian_user_id IS NULL AND pl.removed_at IS NULL\n"
    "     WHERE u.id = $1 AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL AND u.adult_confirmed_at IS NOT NULL"
)

SHARE_CODE_OF = "SELECT share_code FROM users WHERE id = $1"

USER_BY_SHARE_CODE = "SELECT id FROM users WHERE share_code = $1"

INSERT_SHARE_TEXT = "INSERT INTO share_texts (id, user_id, phone) VALUES ($1, $2, $3) ON CONFLICT (user_id, phone) DO NOTHING RETURNING id"

GET_SHARE_TEXT = 'SELECT id, phone, texted, sent_at AS "sentAt" FROM share_texts WHERE id = $1 AND user_id = $2'

BY_PHONE = 'SELECT id, texted, sent_at AS "sentAt" FROM share_texts WHERE user_id = $1 AND phone = $2'

LIST_SHARE_TEXTS = 'SELECT id, phone, texted, sent_at AS "sentAt" FROM share_texts WHERE user_id = $1 ORDER BY created_at, id'

BUMP_TEXTED = 'UPDATE share_texts SET texted = texted + 1, sent_at = now() WHERE id = $1 RETURNING texted, sent_at AS "sentAt"'

DELETE_SHARE_TEXT = "DELETE FROM share_texts WHERE id = $1 AND user_id = $2"

PHONE_USER = "SELECT id, onboarded_at AS onboarded FROM users WHERE phone = $1"

COACH_IMPORTED = """SELECT i.id, i.name, i.phone, i.email, i.sent_at AS "sentAt" FROM client_invites i
  LEFT JOIN invite_texts t ON t.provider_id = i.provider_id AND t.phone = i.phone
  WHERE i.provider_id = $1 AND i.status = 'pending' AND t.phone IS NULL
  ORDER BY i.created_at, i.id"""

GET_IMPORT_INVITE = "SELECT id, name, phone, email, status FROM client_invites WHERE id = $1 AND provider_id = $2"

BUMP_IMPORT_SENT = 'UPDATE client_invites SET sent_at = now() WHERE id = $1 RETURNING sent_at AS "sentAt"'

DELETE_IMPORT_INVITE = "DELETE FROM client_invites WHERE id = $1 AND provider_id = $2 AND status = 'pending'"

QUEUE_SHARE_TEXT = """INSERT INTO share_text_queue (user_id, phone, body) VALUES ($1, $2, $3)
  ON CONFLICT (user_id, phone) DO UPDATE SET body = EXCLUDED.body, attempts = 0, next_attempt_at = now(), last_error = NULL"""
