from __future__ import annotations

from app.core.db import Db, maybe_one

STRIPE_CLASS = 1196310861


ADMISSION_LOCK_BUDGET_MS = 5000

DELETION_LOCK_BUDGET_MS = 15000

ROLLBACK_CODES = ["40P01", "40001"]

STRIPES_OF = """SELECT DISTINCT ((hashtext(u) % 256) + 256) % 256 AS s FROM unnest($1::text[]) AS u ORDER BY s"""

LOCK_TIMEOUT = """SELECT current_setting('lock_timeout') AS v"""

SET_TIMEOUT = """SELECT set_config('lock_timeout', $1, true)"""

ELIGIBLE_SUCCESSOR = """SELECT m.user_id AS "userId" FROM conversation_members m JOIN users u ON u.id = m.user_id
  WHERE m.conversation_id = $1 AND m.left_at IS NULL AND m.user_id <> $2
    AND u.deleted_at IS NULL AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL
  ORDER BY m.member_since ASC, m.user_id ASC LIMIT 1 FOR UPDATE OF m"""

SUCCESSOR_OWNER = """UPDATE conversations SET owner_user_id = $2 WHERE id = $1"""

ARCHIVE_MEMBERS = """UPDATE conversation_members SET left_at = COALESCE(left_at, now()), left_reason = COALESCE(left_reason, 'archived'), left_by_sync = false WHERE conversation_id = $1 AND left_at IS NULL AND user_id <> $2"""

ARCHIVE_CONVO = """UPDATE conversations SET archived_at = now(), owner_user_id = NULL WHERE id = $1"""

LOCKED_GROUPS = """SELECT c.id FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id
     WHERE m.user_id = $1 AND m.left_at IS NULL AND c.kind = 'adult_group' ORDER BY c.id FOR UPDATE OF c"""

OWNER_OF = """SELECT owner_user_id AS owner, archived_at IS NOT NULL AS archived FROM conversations WHERE id = $1"""

LEAVE_MEMBER = """UPDATE conversation_members SET left_at = COALESCE(left_at, now()), left_reason = COALESCE(left_reason, 'left'), left_by_sync = false WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL"""


def shared_lock(stripe: int) -> tuple[str, list[int]]:
    return ("SELECT pg_advisory_xact_lock_shared($1::int, $2::int)", [STRIPE_CLASS, stripe])


def exclusive_lock(stripe: int) -> tuple[str, list[int]]:
    return ("SELECT pg_advisory_xact_lock($1::int, $2::int)", [STRIPE_CLASS, stripe])


async def stripes_of(t: Db, user_ids: list[str]) -> list[int]:
    rows = await t.query(STRIPES_OF, [user_ids])
    return [int(row["s"]) for row in rows]


async def previous_timeout(t: Db) -> str:
    row = await maybe_one(t, LOCK_TIMEOUT)
    assert row is not None
    return row["v"]
