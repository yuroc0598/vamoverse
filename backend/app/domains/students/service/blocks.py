from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.text import fill
from app.domains.students.repo import blocks as repo
from app.domains.students.service.block_reviews import submit_block_reviews
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.students.types import PairBlockState


async def is_blocked(db: Db, provider_id: str, user_id: str | None) -> bool:
    return bool(await maybe_one(db, repo.IS_BLOCKED, [provider_id, user_id]))


async def require_not_blocked(db: Db, provider_id: str, user_id: str | None) -> None:
    if not await is_blocked(db, provider_id, user_id):
        return
    raise fail.forbidden(MESSAGE_COPY["pairBlocked"], {"reason": "blocked_pair"})


async def lock_block_pair(t: Db, a: str, b: str) -> None:
    first, second = (a, b) if a < b else (b, a)
    await t.query(repo.LOCK_PAIR, [f"connection-block:{first}", second])


async def require_can_reach(db: Db, provider_id: str, user_id: str | None) -> None:
    await require_not_blocked(db, provider_id, user_id)
    row = await maybe_one(db, repo.CAN_REACH_SQL, [provider_id, user_id])
    if row is not None:
        raise fail.forbidden(MESSAGE_COPY["pairBlocked"], {"reason": "blocked_pair"})


async def either_blocked(db: Db, a: str | None, b: str | None) -> bool:
    return bool(await maybe_one(db, repo.EITHER_BLOCKED_SQL, [a, b]))


async def require_pair_not_blocked(db: Db, a: str, b: str) -> None:
    if a != b and await either_blocked(db, a, b):
        raise fail.forbidden(MESSAGE_COPY["pairBlocked"], {"reason": "blocked_pair"})


async def require_pair_bookable(db: Db, a: str, b: str, other_name: str) -> None:
    if a != b and await either_blocked(db, a, b):
        raise fail.forbidden(fill(MESSAGE_COPY["cantBook"], name=other_name), {"reason": "blocked_pair"})


async def provider_display_name(db: Db, provider_id: str) -> str:
    rows = await db.query(repo.PROVIDER_NAME_SQL, [provider_id])
    return rows[0]["name"] if rows else "your coach"


async def require_report_pair_not_blocked(db: Db, a: str, b: str | None) -> None:
    if a == b:
        return
    row = await maybe_one(db, repo.REPORT_PAIR_SQL, [a, b])
    if row is not None:
        raise fail.forbidden(MESSAGE_COPY["pairBlocked"], {"reason": "blocked_pair"})


async def provider_user_id(db: Db, provider_id: str) -> str:
    rows = await db.query(repo.PROVIDER_USER_SQL, [provider_id])
    if not rows:
        raise fail.not_found("Coach")
    return rows[0]["userId"]


async def pair_block_state(db: Db, viewer: str, other: str) -> PairBlockState:
    if viewer == other:
        return "none"
    rows = await db.query(repo.PAIR_STATE_SQL, [viewer, other])
    if not rows:
        return "none"
    if rows[0]["mine"]:
        return "byMe"
    if rows[0]["theirs"]:
        return "byThem"
    return "none"


async def remove_pair_follows(t: Db, a: str, b: str) -> None:
    first, second = (a, b) if a < b else (b, a)
    await t.query(repo.LOCK_PAIR, [f"follow-pair:{first}", second])
    await t.query(repo.DELETE_PAIR_FOLLOWS, [a, b])
    await t.query(repo.DELETE_PAIR_CONNECTION, [first, second])


async def block_user(t: Db, blocker: str, blocked: str) -> None:
    await lock_block_pair(t, blocker, blocked)
    await t.query(repo.INSERT_USER_BLOCK, [blocker, blocked])
    await remove_pair_follows(t, blocker, blocked)
    await submit_block_reviews(t, blocker, blocked)


async def unblock_user(db: Db, blocker: str, blocked: str) -> None:
    await db.query(repo.DELETE_USER_BLOCK, [blocker, blocked])


async def unblock(db: Db, provider_id: str, user_id: str) -> None:
    await db.query(repo.DELETE_PROVIDER_BLOCK, [provider_id, user_id])
