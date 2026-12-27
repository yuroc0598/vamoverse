from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one
from app.domains.accounts.repo.photo_policy import photo_user_ok_part
from app.domains.students.repo.picker_display import picker_guardian_sql, picker_provider_sql, picker_role_sql, picker_self_level_cols, picker_self_level_sql

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import NewGroupRow

SHOW_NAME_SQL = "COALESCE(u.show_name_in_new_groups AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL AND u.deleted_at IS NULL, false)"

LOCK_GROUP = """SELECT c.id, c.owner_user_id AS "ownerUserId", c.archived_at AS "archivedAt", c.title, c.mode FROM conversations c WHERE c.id = $1 AND c.kind = 'adult_group' FOR UPDATE"""

ACTIVE_MEMBER = """SELECT 1 FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL WHERE m.conversation_id = $1 AND m.user_id = $2 AND m.left_at IS NULL"""

ELIGIBLE_ADULTS = """SELECT u.id FROM users u WHERE u.id = ANY($2::text[]) AND u.id <> $1 AND u.deleted_at IS NULL AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM connections c WHERE (c.user_a = $1 AND c.user_b = u.id) OR (c.user_a = u.id AND c.user_b = $1))
       AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id) OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1))
       AND NOT EXISTS (SELECT 1 FROM provider_blocks vb JOIN providers sp ON sp.id = vb.provider_id
         WHERE (sp.user_id = u.id AND vb.user_id = $1) OR (sp.user_id = $1 AND vb.user_id = u.id))"""

REQUIRE_ADULT = """SELECT (adult_confirmed_at IS NOT NULL AND onboarded_at IS NOT NULL AND deleted_at IS NULL) AS ok FROM users WHERE id = $1"""

SEAT_FIRST_JOIN = f"""INSERT INTO chat_first_join (user_id, kind, source_id, show_name) SELECT u.id, 'adult_group', $1, {SHOW_NAME_SQL} FROM users u WHERE u.id = ANY($2::text[]) ON CONFLICT DO NOTHING"""

SEAT_MEMBERS = f"""INSERT INTO conversation_members (conversation_id, user_id, show_name, member_since)
     SELECT $1, u.id, {SHOW_NAME_SQL}, now() FROM users u WHERE u.id = ANY($2::text[])
     ON CONFLICT (conversation_id, user_id) DO UPDATE SET left_at = NULL, left_reason = NULL, left_by_sync = false, member_since = now()
       WHERE conversation_members.left_at IS NOT NULL AND conversation_members.left_reason = 'removed'"""


NEW_GROUP_PEOPLE_SQL = f"""SELECT u.id AS "userId", u.display_name AS name, u.username, CASE WHEN {photo_user_ok_part("$1")} THEN u.avatar_url END AS "photoUrl",
       u.city AS area, {picker_self_level_cols()}, {picker_provider_sql("u.id")} AS "isProvider",
       {picker_role_sql(picker_provider_sql("u.id"), "false", picker_guardian_sql("u.id"), "NULL", "NULL")}
     FROM connections c JOIN users u ON u.id = CASE WHEN c.user_a = $1 THEN c.user_b ELSE c.user_a END
     {picker_self_level_sql("u.id")}
     WHERE (c.user_a = $1 OR c.user_b = $1) AND u.deleted_at IS NULL AND u.adult_confirmed_at IS NOT NULL AND u.onboarded_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_user_id = $1 AND b.blocked_user_id = u.id) OR (b.blocker_user_id = u.id AND b.blocked_user_id = $1))
       AND NOT EXISTS (SELECT 1 FROM provider_blocks vb JOIN providers sp ON sp.id = vb.provider_id
         WHERE (sp.user_id = u.id AND vb.user_id = $1) OR (sp.user_id = $1 AND vb.user_id = u.id))
     ORDER BY u.display_name, u.id LIMIT 500"""


CLAIM_REQUEST = (
    """INSERT INTO chat_group_requests (creator_user_id, request_id, payload_hash) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING request_id"""
)

PRIOR_REQUEST = """SELECT payload_hash AS hash, conversation_id AS "conversationId" FROM chat_group_requests WHERE creator_user_id = $1 AND request_id = $2"""

OPEN_REQUEST = """SELECT 1 FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id AND c.archived_at IS NULL
         WHERE m.conversation_id = $1 AND m.user_id = $2 AND m.left_at IS NULL"""

NEW_CONVERSATION = """INSERT INTO conversations (id, kind, title, mode, creator_user_id, owner_user_id, last_message_at) VALUES ($1, 'adult_group', $2, 'chat', $3, $3, now())"""

STAMP_REQUEST = """UPDATE chat_group_requests SET conversation_id = $3 WHERE creator_user_id = $1 AND request_id = $2"""

RATE_CHARGE = """INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), $2)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start <= now() - interval '1 hour' THEN $2 ELSE rate_limits.count + $2 END,
       window_start = CASE WHEN rate_limits.window_start <= now() - interval '1 hour' THEN now() ELSE rate_limits.window_start END
     RETURNING count"""

ACTIVE_COUNT = """SELECT count(*)::int AS n FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL WHERE m.conversation_id = $1 AND m.left_at IS NULL"""

MEMBER_STATES = """SELECT user_id AS "userId", left_at AS "leftAt", left_reason AS reason FROM conversation_members WHERE conversation_id = $1 AND user_id = ANY($2::text[])"""

ACTIVE_OTHERS = """SELECT m.user_id AS "userId" FROM conversation_members m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL WHERE m.conversation_id = $1 AND m.left_at IS NULL AND m.user_id <> $2"""

LOCK_MEMBER = """SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2 FOR UPDATE"""

REMOVE_MEMBER = """UPDATE conversation_members SET left_at = now(), left_reason = 'removed', left_by_sync = false WHERE conversation_id = $1 AND user_id = $2 AND left_at IS NULL"""

RENAME_GROUP = """UPDATE conversations SET title = $2 WHERE id = $1"""

IS_ADULT_GROUP = """SELECT 1 FROM conversations WHERE id = $1 AND kind = 'adult_group'"""

SET_MODE = """UPDATE conversations SET mode = $2 WHERE id = $1"""

LEAVE_MEMBER = """UPDATE conversation_members SET left_at = COALESCE(left_at, now()), left_reason = COALESCE(left_reason, 'left'), left_by_sync = false WHERE conversation_id = $1 AND user_id = $2"""


async def new_group_people(dbh: Db, actor: Actor) -> list[NewGroupRow]:
    return await dbh.query(NEW_GROUP_PEOPLE_SQL, [actor["userId"]])


async def eligible_adults(t: Db, creator: str, ids: list[str]) -> set[str]:
    if not ids:
        return set()
    rows = await t.query(ELIGIBLE_ADULTS, [creator, ids])
    return {row["id"] for row in rows}


async def active_count(t: Db, conversation_id: str) -> int:
    row = await maybe_one(t, ACTIVE_COUNT, [conversation_id])
    assert row is not None
    return row["n"]


async def seat(t: Db, conversation_id: str, ids: list[str]) -> None:
    await t.query(SEAT_FIRST_JOIN, [conversation_id, ids])
    await t.query(SEAT_MEMBERS, [conversation_id, ids])
