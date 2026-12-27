from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one, tx
from app.core.ratelimit import enforce_rate_limit
from app.domains.accounts.service.share import resolve_share_target
from app.domains.connections.repo import connections as repo
from app.domains.connections.service.connections import connection_states, enforce_connection_request_limit
from app.domains.connections.service.follows import follow_in_tx, lock_pair, pair_state
from app.domains.students.service.blocks import either_blocked, lock_block_pair

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.connections.types import ConnectionState, Mine, Preview, Submit, TargetProfile


async def mine_qr(db: Db, actor: Actor) -> Mine:
    row = await maybe_one(db, repo.ADULT_SELF_SQL, [actor["userId"]])
    if row is None:
        return {"eligible": False}
    return {"eligible": True, "code": row["code"], "path": f"/q/{row['code']}"}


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
    target = await resolve_share_target(db, code)
    if target is None or target == actor["userId"]:
        return {"available": False}
    profile = await _available_target(db, actor["userId"], target)
    if profile is None:
        return {"available": False}
    state = await _state_between(db, actor["userId"], target)
    pair = await pair_state(db, actor["userId"], target)
    return {
        "available": True,
        "name": profile["name"],
        "photoUrl": profile["photoUrl"],
        "state": state if state is not None else "none",
        "userId": target,
        "follow": {"following": pair["following"], "followedBy": pair["followedBy"], "connected": pair["connected"]},
    }


async def connect_by_qr(actor: Actor, code: str) -> Submit:
    if not _scanner_can_connect(actor):
        return {"available": False}
    async with tx() as t:
        target = await resolve_share_target(t, code)
        if target is None or target == actor["userId"]:
            return {"available": False}
        await lock_block_pair(t, actor["userId"], target)
        await t.query(repo.LOCK_USERS_SQL, [actor["userId"], target])
        if await _available_target(t, actor["userId"], target) is None:
            return {"available": False}
        await lock_pair(t, actor["userId"], target)
        state = await _state_between(t, actor["userId"], target)
        if state is not None:
            return {"state": state, "following": state in ("sent", "connected"), "connected": state == "connected", "userId": target}
        await enforce_connection_request_limit(t, actor["userId"])
        done = await follow_in_tx(t, actor["userId"], target, "qr", actor["displayName"])
        connected = done["connected"]
        return {"state": "connected" if connected else "sent", "following": True, "connected": connected, "userId": target}
