from __future__ import annotations

import base64
import hashlib
import hmac
import re
from typing import TYPE_CHECKING, Any

from app.core import settings
from app.core.db import Db
from app.core.errors import fail
from app.core.unset import UNSET
from app.domains.chat.repo import mentions as repo
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.chat.types import MentionSpanInput

MENTIONS_MAX = 20

MENTION_SPANS_MAX = 50

MENTION_TOKEN = "@member"

_REF_FORMAT = re.compile(r"\A[A-Za-z0-9_-]{22}\Z", re.ASCII)

REF_LENGTH = 22


def mention_ref(conversation_id: str, sender_user_id: str, target_user_id: str) -> str:
    digest = hmac.new(
        settings.secret("LINK_SECRET").encode(),
        f"chat-mention:v1:{conversation_id}:{sender_user_id}:{target_user_id}".encode(),
        hashlib.sha256,
    ).digest()
    return base64.urlsafe_b64encode(digest).decode().rstrip("=")[:REF_LENGTH]


async def mentionable_users(db: Db, conversation_id: str, provider_id: str | None, sender_user_id: str) -> list[str]:
    rows = await db.query(repo.MENTIONABLE_USERS, [conversation_id, sender_user_id, provider_id])
    return [r["userId"] for r in rows]


def invalid_mention() -> Any:
    return fail.bad_request(MESSAGE_COPY["mentionInvalid"], {"reason": "mention_invalid", "field": "mentions"})


async def resolve_mention_refs(db: Db, conversation_id: str, provider_id: str | None, sender_user_id: str, refs: list[str] | None = None) -> dict[str, str]:
    out: dict[str, str] = {}
    if not refs:
        return out
    if len(refs) > MENTIONS_MAX or any(not _REF_FORMAT.search(ref) for ref in refs):
        raise invalid_mention()
    eligible = {
        mention_ref(conversation_id, sender_user_id, user_id): user_id for user_id in await mentionable_users(db, conversation_id, provider_id, sender_user_id)
    }
    for ref in refs:
        user_id = eligible.get(ref)
        if user_id is None:
            raise invalid_mention()
        out[ref] = user_id
    return out


def _safe_int(value: Any) -> bool:
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return -(2**53 - 1) <= value <= 2**53 - 1
    if isinstance(value, float):
        return value.is_integer() and -(2**53 - 1) <= value <= 2**53 - 1
    return False


def check_mention_spans(body: str, refs: list[str] | None = None, spans: Any = UNSET) -> list[MentionSpanInput]:
    if spans is UNSET:
        return []
    if not isinstance(spans, list) or len(spans) > MENTION_SPANS_MAX:
        raise invalid_mention()
    units = body.encode("utf-16-le", "surrogatepass")
    size = len(units) // 2

    def slice_units(start: int, end: int) -> str:
        return units[start * 2 : end * 2].decode("utf-16-le", "surrogatepass")

    checked: list[MentionSpanInput] = []
    previous_end = 0
    for span in spans:
        if not isinstance(span, dict):
            raise invalid_mention()
        keys = list(span.keys())
        ref = span.get("ref")
        start = span.get("start")
        end = span.get("end")
        if len(keys) != 3 or not isinstance(ref, str) or not _REF_FORMAT.search(ref) or not _safe_int(start) or not _safe_int(end):
            raise invalid_mention()
        if isinstance(start, bool) or not isinstance(start, (int, float)) or isinstance(end, bool) or not isinstance(end, (int, float)):
            raise invalid_mention()
        start = int(start)
        end = int(end)
        if start < previous_end or end != start + len(MENTION_TOKEN) or end > size or slice_units(start, end) != MENTION_TOKEN:
            raise invalid_mention()
        previous_end = end
        checked.append({"ref": ref, "start": start, "end": end})
    wanted = set(refs or [])
    seen = {span["ref"] for span in checked}
    if len(wanted) != len(seen) or any(ref not in wanted for ref in seen):
        raise invalid_mention()
    return checked
