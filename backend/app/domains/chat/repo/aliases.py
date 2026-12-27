PENDING_ALIASES = 'SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id = $1 AND alias IS NULL ORDER BY joined_at, user_id'

PENDING_ANY = (
    'SELECT conversation_id AS "cid", user_id AS "userId" FROM conversation_members WHERE conversation_id = ANY($1::text[]) AND alias IS NULL'
    " ORDER BY conversation_id, joined_at, user_id"
)

ALIAS_LOCK = "SELECT pg_advisory_xact_lock($1::int, hashtext($2))"

ALIAS_CANDIDATES = (
    'SELECT user_id AS "userId", alias, alias_noun AS noun FROM conversation_members WHERE conversation_id = $1 AND (alias IS NOT NULL OR user_id = $2)'
)

SET_ALIAS = "UPDATE conversation_members SET alias = $3, alias_noun = $4 WHERE conversation_id = $1 AND user_id = $2 AND alias IS NULL"
