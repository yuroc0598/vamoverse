from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import text
from app.core.db import Db
from app.domains.chat.repo import mention_labels as repo
from app.domains.chat.service.members import member_label
from app.domains.chat.service.mentions import MENTION_TOKEN, mentionable_users
from app.domains.chat.types import Shown
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.chat.types import MentionSource, MentionSpan

SELF_MENTION_LABEL = "Me"


def _slice_units(body: str, start: int, end: int) -> str:
    units = body.encode("utf-16-le", "surrogatepass")
    return units[start * 2 : end * 2].decode("utf-16-le", "surrogatepass")


async def mention_spans_for(db: Db, conversation_id: str, viewer_user_id: str, viewer_host: bool, sources: list[MentionSource]) -> dict[str, list[MentionSpan]]:
    out: dict[str, list[MentionSpan]] = {}
    if not sources:
        return out
    convo = await db.query(repo.LABEL_CONVO, [conversation_id])
    if not convo or convo[0]["kind"] == "direct" or convo[0]["kind"] == "pair":
        return out
    rows = await db.query(
        repo.LABEL_SPANS,
        [conversation_id, list(dict.fromkeys(s["messageId"] for s in sources))],
    )
    if not rows:
        return out
    can_mention = set(await mentionable_users(db, conversation_id, convo[0]["providerId"], viewer_user_id))
    wanted = list(dict.fromkeys(r["userId"] for r in rows if r["userId"] != viewer_user_id and r["userId"] in can_mention))
    people = (
        await db.query(
            repo.PEOPLE_SQL,
            [conversation_id, wanted],
        )
        if wanted
        else []
    )
    labels: dict[str, str] = {}
    for p in people:
        label = text.trim(
            member_label(
                viewer_host,
                Shown(mine=False, host=p["host"], showName=bool(p["showName"]), alias=p["alias"], name=p["name"], photoUrl=None),
            )
        )
        if label and label != MESSAGE_COPY["memberNoName"]:
            labels[p["userId"]] = label
    if any(r["userId"] == viewer_user_id for r in rows):
        viewer_active = (
            len(
                await db.query(
                    repo.VIEWER_ACTIVE,
                    [conversation_id, viewer_user_id],
                )
            )
            > 0
        )
    else:
        viewer_active = False
    by_message: dict[str, list] = {}
    for r in rows:
        by_message.setdefault(r["messageId"], []).append(r)
    for source in sources:
        spans: list[MentionSpan] = []
        for r in by_message.get(source["messageId"], []):
            if r["body"] != source["body"] or _slice_units(source["body"], r["start"], r["end"]) != MENTION_TOKEN:
                continue
            label = (SELF_MENTION_LABEL if viewer_active else None) if r["userId"] == viewer_user_id else labels.get(r["userId"])
            if label:
                spans.append({"start": r["start"], "end": r["end"], "label": label})
        if spans:
            out[source["key"]] = spans
    return out
