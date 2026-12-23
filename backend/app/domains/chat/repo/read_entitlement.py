from __future__ import annotations

from typing import TYPE_CHECKING

from app.domains.chat.repo.notify_tier import mute_choice_sql, mute_until_sql, muted_sql, notify_tier_sql
from app.domains.chat.repo.threads import NOT_BLOCKED, qualifying_sql

if TYPE_CHECKING:
    from app.domains.chat.types import ThreadKind

LIVE_USER = """SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL"""


MEMBER_TIER_SQL = f"""SELECT {muted_sql("cm")} AS muted, {notify_tier_sql("cm")} AS "notifyTier", {mute_until_sql("cm")} AS "muteUntil", {mute_choice_sql("cm")} AS "muteChoice"
     FROM conversation_members cm WHERE cm.conversation_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL"""


def eligibility_sql(kind: ThreadKind) -> str:
    return f"""SELECT EXISTS (SELECT 1 FROM (SELECT pr.user_id AS u, '-infinity'::timestamptz AS since FROM conversations c JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1
         UNION ALL {qualifying_sql(kind, False, "$3")}) q WHERE q.u = $2 AND {NOT_BLOCKED}) AS ok"""
