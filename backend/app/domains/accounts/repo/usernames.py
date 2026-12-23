TAKE_SQL = """UPDATE users SET username = $2, updated_at = now() WHERE id = $1
  AND NOT EXISTS (SELECT 1 FROM users o WHERE o.username = $2 AND o.id <> $1) RETURNING id"""

SUGGEST_TAKEN = "SELECT username AS name FROM users WHERE username = ANY($1) AND id <> $2"

SAVEPOINT_TAKE = "SAVEPOINT take_username"

RELEASE_TAKE = "RELEASE SAVEPOINT take_username"

ROLLBACK_TAKE = "ROLLBACK TO SAVEPOINT take_username"
