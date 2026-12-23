PRUNE_SQL = "DELETE FROM assistant_preapprovals WHERE user_id = $1 AND (used_at IS NOT NULL OR expires_at <= $2::timestamptz)"

MATCH_SQL = "SELECT family, scope FROM assistant_preapprovals\n     WHERE user_id = $1 AND family = $2 AND used_at IS NULL AND expires_at > $3::timestamptz"

CONSUME_SQL = (
    "UPDATE assistant_preapprovals SET used_at = now()\n"
    "     WHERE user_id = $1 AND family = $2 AND used_at IS NULL AND expires_at > $3::timestamptz\n"
    "     RETURNING family"
)

DELETE_ALL_SQL = "DELETE FROM assistant_preapprovals WHERE user_id = $1"

DELETE_FAMILY_SQL = "DELETE FROM assistant_preapprovals WHERE user_id = $1 AND family = $2"

UPSERT_SQL = (
    "INSERT INTO assistant_preapprovals (user_id, family, scope, expires_at, used_at)\n"
    "     VALUES ($1, $2, $3, $4::timestamptz, NULL)\n"
    "     ON CONFLICT (user_id, family)\n"
    "     DO UPDATE SET scope = EXCLUDED.scope, expires_at = EXCLUDED.expires_at, used_at = NULL"
)
