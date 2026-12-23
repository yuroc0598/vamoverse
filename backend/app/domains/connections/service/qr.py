from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one, tx
from app.core.ratelimit import enforce_rate_limit
from app.domains.connections.repo import connections as repo
from app.domains.connections.service.connections import (
    connection_states,
    enforce_connection_request_limit,
    insert_connection_request,
)
from app.domains.connections.service.qr_code import open_adult_qr, seal_adult_qr
from app.domains.students.service.blocks import either_blocked, lock_block_pair

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.connections.types import ConnectionState, Mine, Preview, Submit, TargetProfile


async def mine_qr(db: Db, actor: Actor) -> Mine:
    if not await maybe_one(db, repo.ADULT_SELF_SQL, [actor["userId"]]):
        return {"eligible": False}
    code = seal_adult_qr(actor["userId"])
    if not code:
        return {"eligible": False}
    return {"eligible": True, "code": code, "path": f"/q/{code}"}


def _scanner_can_connect(actor: Actor) -> bool:
    return actor["adultConfirmed"] and actor["onboarded"] and actor["phoneVerified"] and actor["next"] == "done" and not actor["needsRatingOrTier"]


async def _available_target(db: Db, viewer: str, target: str) -> TargetProfile | None:
    profile = await maybe_one(db, repo.QR_TARGET_SQL, [viewer, target])
    if profile is None:
        return None
    if await either_blocked(db, viewer, target):
        return None
    return profile


async def _state_between(db: Db, viewer: str, target: str) -> ConnectionState:
    return (await connection_states(db, viewer, [target])).get(target)


async def resolve_qr(db: Db, actor: Actor, code: str) -> Preview:
    await enforce_rate_limit(db, f"qr.resolve:{actor['userId']}", 60, 60)
    if not _scanner_can_connect(actor):
        return {"available": False}
    target = open_adult_qr(code)
    if target is None or target == actor["userId"]:
        return {"available": False}
    profile = await _available_target(db, actor["userId"], target)
    if profile is None:
        return {"available": False}
    state = await _state_between(db, actor["userId"], target)
    return {"available": True, "name": profile["name"], "photoUrl": profile["photoUrl"], "state": state if state is not None else "none"}


async def connect_by_qr(actor: Actor, code: str) -> Submit:
    if not _scanner_can_connect(actor):
        return {"available": False}
    target = open_adult_qr(code)
    if target is None or target == actor["userId"]:
        return {"available": False}
    async with tx() as t:
        await lock_block_pair(t, actor["userId"], target)
        await t.query(repo.LOCK_USERS_SQL, [actor["userId"], target])
        if await _available_target(t, actor["userId"], target) is None:
            return {"available": False}
        state = await _state_between(t, actor["userId"], target)
        if state is not None:
            return {"state": state}
        await enforce_connection_request_limit(t, actor["userId"])
        request_id = await insert_connection_request(t, actor, target, None)
        if request_id is not None:
            return {"state": "sent"}
        current = await _state_between(t, actor["userId"], target)
        return {"state": current} if current is not None else {"available": False}
