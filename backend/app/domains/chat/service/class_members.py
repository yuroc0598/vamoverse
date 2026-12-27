from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.domains.chat.repo import class_members as repo
from app.domains.chat.repo.adult_group import eligible_adults
from app.domains.chat.service.adult_group_ref import member_ref
from app.domains.chat.service.class_texts import CLASS_MEMBERS_COPY
from app.domains.chat.service.threads import load_convo
from app.domains.chat.types import AddMembersResult

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor


async def is_offering_chat(db: Db, thread_id: str) -> bool:
    convo = await load_convo(db, thread_id)
    return bool(convo and convo["kind"] == "offering" and convo["offeringId"])


async def _lock_offering(t: Db, actor: Actor, thread_id: str) -> Any:
    thread = await maybe_one(t, repo.OFFERING_THREAD, [thread_id])
    if not thread:
        raise fail.not_found("Group")
    if thread["providerUserId"] != actor["userId"]:
        raise fail.forbidden(CLASS_MEMBERS_COPY["notCoach"], {"reason": "not_class_coach"})
    return thread


def _someone() -> Any:
    return fail.not_found("Someone you chose")


async def add_offering_members(db: Db, actor: Actor, payload: dict[str, Any]) -> AddMembersResult:
    ids = list(dict.fromkeys(payload["userIds"]))
    async with tx() as t:
        thread = await _lock_offering(t, actor, payload["threadId"])
        if actor["userId"] in ids:
            raise _someone()
        state = {row["userId"]: row for row in await t.query(repo.MEMBER_STATES, [thread["id"], ids])} if ids else {}
        if any(row.get("reason") == "left" for row in state.values()):
            raise _someone()
        if len(await eligible_adults(t, actor["userId"], ids)) != len(ids):
            raise _someone()
        admit = [member_id for member_id in ids if (found := state.get(member_id)) is None or found["leftAt"] is not None]
        if admit:
            await t.query(repo.SEAT_OFFERING, [thread["id"], thread["offeringId"], admit])
            for member_id in admit:
                await t.query(repo.EDIT_UPSERT, [thread["id"], member_id, "added", actor["userId"]])
        row: Any = await maybe_one(t, repo.ACTIVE_COUNT, [thread["id"]])
        assert row is not None
        return {"memberCount": row["n"]}


async def remove_offering_member(db: Db, actor: Actor, payload: dict[str, Any]) -> None:
    async with tx() as t:
        thread = await _lock_offering(t, actor, payload["threadId"])
        active = [m["user_id"] for m in await t.query(repo.ACTIVE_OTHERS, [thread["id"], actor["userId"]])]
        target = next((user_id for user_id in active if member_ref(thread["id"], actor["userId"], user_id) == payload["memberRef"]), None)
        if target is None:
            raise fail.not_found("Member")
        await t.query(repo.REMOVE_OFFERING_MEMBER, [thread["id"], target])
        await t.query(repo.EDIT_UPSERT, [thread["id"], target, "removed", actor["userId"]])
