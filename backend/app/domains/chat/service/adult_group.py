from __future__ import annotations

import asyncio
import hashlib
from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING, Any, TypedDict, TypeVar

from app.core import json as codec
from app.core import settings
from app.core.db import Db, db, maybe_one, tx
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.accounts.service.chat_boundary import chat_boundary_matches
from app.domains.accounts.service.visibility import display_area, readable_lines_many
from app.domains.chat.repo import adult_group as repo
from app.domains.chat.service import adult_group_lifecycle as lifecycle
from app.domains.chat.service.adult_group_ref import member_ref
from app.domains.chat.service.threads import settle_aliases
from app.domains.students.service.blocks import lock_block_pair
from app.domains.students.service.picker_display import picker_rating_numbers
from app.shared.wording import ERROR_REASONS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import (
        AddMembersPayload,
        AddMembersResult,
        ChatMode,
        GroupPerson,
        NewGroupPayload,
        NewGroupPeople,
        NewGroupResult,
        NewGroupRow,
        RemoveMemberPayload,
        RemoveMemberResult,
        RenamePayload,
        RenameResult,
        WebBinding,
    )

ADULT_GROUP_MAX = 100

ADD_REQUESTS_PER_HOUR = 10

ADD_IDS_PER_HOUR = 100


class Locked(TypedDict):
    id: str
    ownerUserId: str
    title: str
    mode: ChatMode


def _unavailable() -> Any:
    return fail.forbidden("Groups of people you know are not available yet.", {"reason": "adult_groups_unavailable"})


def _missing() -> Any:
    return fail.not_found("Group")


def _not_eligible() -> Any:
    return fail.not_found("Someone you chose")


_R = TypeVar("_R")


async def _mutate(fn: Callable[[], Awaitable[_R]]) -> _R:
    try:
        return await fn()
    except Exception as error:
        if lifecycle.is_rolled_back(error):
            raise lifecycle.busy("adult_groups_busy") from error
        raise


async def _admission(actor: Actor, user_ids: list[str], fn: Callable[[Db], Awaitable[_R]]) -> _R:
    async def run() -> _R:
        async with tx() as t:
            await lifecycle.acquire_stripes(
                t, [actor["userId"], *user_ids], "shared", {"budgetMs": lifecycle.admission_budget_ms(), "reason": "adult_groups_busy"}
            )
            return await fn(t)

    return await _mutate(run)


async def _lock_group(t: Db, actor: Actor, conversation_id: str, owner_only: bool) -> Locked:
    row = await maybe_one(t, repo.LOCK_GROUP, [conversation_id])
    if row is None or row["archivedAt"] is not None or not row["ownerUserId"]:
        raise _missing()
    active = await maybe_one(t, repo.ACTIVE_MEMBER, [conversation_id, actor["userId"]])
    if active is None:
        raise _missing()
    if owner_only and row["ownerUserId"] != actor["userId"]:
        raise fail.forbidden("Only the group admin can do that.", {"reason": "not_group_admin"})
    return {"id": row["id"], "ownerUserId": row["ownerUserId"], "title": row["title"], "mode": row["mode"]}


async def _lock_pairs(t: Db, actor_id: str, ids: list[str]) -> None:
    for member_id in sorted(ids):
        await lock_block_pair(t, actor_id, member_id)


async def _require_adult(t: Db, user_id: str) -> None:
    row = await maybe_one(t, repo.REQUIRE_ADULT, [user_id])
    if not row or not row["ok"]:
        raise fail.forbidden(ERROR_REASONS["setup_required"], {"reason": "setup_required"})


async def new_group_people(dbh: Db, actor: Actor) -> NewGroupPeople:
    if not settings.adult_groups_enabled():
        raise _unavailable()
    people = await repo.new_group_people(dbh, actor)
    seen = await readable_lines_many(dbh, actor["userId"], [row["userId"] for row in people])
    return {"people": [{**_person(row, seen.get(row["userId"])), "roleLabel": row["roleLabel"], "isStudent": not row["isProvider"]} for row in people]}


def _person(row: NewGroupRow, lines: dict[str, bool] | None) -> GroupPerson:
    ratings = picker_rating_numbers({"ntrp": row["selfNtrp"], "utrSingles": row["selfUtrSingles"]})
    return {
        "userId": row["userId"],
        "name": row["name"],
        "username": row["username"],
        "photoUrl": row["photoUrl"],
        "area": display_area(lines, row["area"]),
        "ntrp": ratings["ntrp"],
        "utr": ratings["utr"],
    }


def _hash_of(name: str, ids: list[str]) -> str:
    return hashlib.sha256(codec.text({"name": name, "ids": sorted(ids)}).encode()).hexdigest()


async def new_group(actor: Actor, payload: NewGroupPayload) -> NewGroupResult:
    if not settings.adult_groups_enabled():
        raise _unavailable()
    ids = list(dict.fromkeys(payload["userIds"]))
    digest = _hash_of(payload["name"], ids)

    async def run(t: Db) -> NewGroupResult:
        await _require_adult(t, actor["userId"])
        claimed = await t.query(repo.CLAIM_REQUEST, [actor["userId"], payload["requestId"], digest])
        if not claimed:
            prior = await maybe_one(t, repo.PRIOR_REQUEST, [actor["userId"], payload["requestId"]])
            if prior is None or prior["hash"] != digest:
                raise fail.conflict("That request was already used for something else.", {"reason": "request_reused"})
            opened = await maybe_one(t, repo.OPEN_REQUEST, [prior["conversationId"], actor["userId"]]) if prior["conversationId"] else None
            if opened is None:
                raise fail.conflict("That group is no longer available.", {"reason": "request_closed"})
            return {"threadId": prior["conversationId"], "created": False}
        await _lock_pairs(t, actor["userId"], ids)
        if len(await repo.eligible_adults(t, actor["userId"], ids)) != len(ids):
            raise _not_eligible()
        if len(ids) + 1 > ADULT_GROUP_MAX:
            raise fail.bad_request("A group can have up to 100 people.", {"reason": "group_full"})
        thread_id = new_id("cnv")
        await t.query(repo.NEW_CONVERSATION, [thread_id, payload["name"], actor["userId"]])
        await repo.seat(t, thread_id, [actor["userId"], *ids])
        await t.query(repo.STAMP_REQUEST, [actor["userId"], payload["requestId"], thread_id])
        return {"threadId": thread_id, "created": True}

    out = await _admission(actor, ids, run)
    if out["created"]:
        await settle_aliases(out["threadId"])
    return out


async def _guarded_charge(key: str, amount: int, limit: int) -> Any:
    try:
        await _charge(key, amount, limit)
        return None
    except Exception as error:
        return error


async def _charge(key: str, amount: int, limit: int) -> None:
    rows = await db.query(repo.RATE_CHARGE, [key, amount])
    if rows[0]["count"] > limit:
        raise fail.rate_limited()


async def _charge_adds(actor_id: str, conversation_id: str, requested: int) -> None:
    base = f"add-group-members:{conversation_id}:{actor_id}"
    first, second = await asyncio.gather(
        _guarded_charge(f"{base}:requests", 1, ADD_REQUESTS_PER_HOUR),
        _guarded_charge(f"{base}:ids", requested, ADD_IDS_PER_HOUR),
    )
    if first is not None or second is not None:
        raise first if first is not None else second


async def add_group_members(actor: Actor, payload: AddMembersPayload) -> AddMembersResult:
    if not settings.adult_groups_enabled():
        raise _unavailable()
    ids = list(dict.fromkeys(payload["userIds"]))
    await _charge_adds(actor["userId"], payload["threadId"], len(ids))

    async def run(t: Db) -> AddMembersResult:
        group = await _lock_group(t, actor, payload["threadId"], True)
        if actor["userId"] in ids:
            raise _not_eligible()
        rows = await t.query(repo.MEMBER_STATES, [group["id"], ids])
        state = {row["userId"]: row for row in rows}
        admit = [member_id for member_id in ids if (found := state.get(member_id)) is None or found["leftAt"] is not None]
        if any(state.get(member_id, {}).get("reason") == "left" for member_id in admit):
            raise _not_eligible()
        await _lock_pairs(t, actor["userId"], admit)
        if len(await repo.eligible_adults(t, actor["userId"], admit)) != len(admit):
            raise _not_eligible()
        if await repo.active_count(t, group["id"]) + len(admit) > ADULT_GROUP_MAX:
            raise fail.bad_request("A group can have up to 100 people.", {"reason": "group_full"})
        if admit:
            await repo.seat(t, group["id"], admit)
        return {"memberCount": await repo.active_count(t, group["id"])}

    out = await _admission(actor, ids, run)
    await settle_aliases(payload["threadId"])
    return out


async def remove_group_member(actor: Actor, payload: RemoveMemberPayload) -> RemoveMemberResult:
    async def run() -> RemoveMemberResult:
        async with tx() as t:
            group = await _lock_group(t, actor, payload["threadId"], True)
            active = await t.query(repo.ACTIVE_OTHERS, [group["id"], actor["userId"]])
            target = next((m for m in active if member_ref(group["id"], actor["userId"], m["userId"]) == payload["memberRef"]), None)
            if target is None:
                raise fail.not_found("Member")
            await t.query(repo.LOCK_MEMBER, [group["id"], target["userId"]])
            await t.query(repo.REMOVE_MEMBER, [group["id"], target["userId"]])
            return {"removed": True}

    return await _mutate(run)


async def rename_group(actor: Actor, payload: RenamePayload) -> RenameResult:
    async def run() -> RenameResult:
        async with tx() as t:
            group = await _lock_group(t, actor, payload["threadId"], True)
            await t.query(repo.RENAME_GROUP, [group["id"], payload["name"]])
            return {"title": payload["name"]}

    return await _mutate(run)


async def _is_adult_group(conversation_id: str) -> bool:
    return bool(await maybe_one(db, repo.IS_ADULT_GROUP, [conversation_id]))


async def set_group_mode(actor: Actor, conversation_id: str, mode: ChatMode) -> bool:
    if not await _is_adult_group(conversation_id):
        return False

    async def run() -> None:
        async with tx() as t:
            group = await _lock_group(t, actor, conversation_id, True)
            await t.query(repo.SET_MODE, [group["id"], mode])

    await _mutate(run)
    return True


async def leave_adult_group(actor: Actor, conversation_id: str, web: WebBinding | None = None) -> bool:
    if not await _is_adult_group(conversation_id):
        return False
    key = web.get("authSessionKey") if web is not None else None
    if web is not None and web.get("authKind") == "web" and (not key or not chat_boundary_matches(key, web.get("chatBoundary"))):
        raise fail.unauthorized(ERROR_REASONS["session_expired"], {"reason": "session_changed"})

    async def run() -> None:
        async with tx() as t:
            group = await _lock_group(t, actor, conversation_id, False)
            if group["ownerUserId"] == actor["userId"]:
                await lifecycle.succeed_or_archive(t, group["id"], actor["userId"])
            await t.query(repo.LOCK_MEMBER, [group["id"], actor["userId"]])
            await t.query(repo.LEAVE_MEMBER, [group["id"], actor["userId"]])

    await _mutate(run)
    return True
