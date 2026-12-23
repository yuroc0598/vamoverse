from __future__ import annotations

CHILD = "SELECT id FROM players WHERE id = $1 AND guardian_user_id = $2 AND removed_at IS NULL"

SIBLINGS = "SELECT display_name AS name FROM players WHERE guardian_user_id = $1 AND removed_at IS NULL AND id <> $2"
