from __future__ import annotations

import math
import time
from typing import TYPE_CHECKING, Any, Literal

from app.core import settings
from app.core.db import Db, maybe_one
from app.core.errors import fail, pg_code
from app.domains.chat.repo import adult_group_lifecycle as repo

if TYPE_CHECKING:
    from app.domains.chat.types import AcquireOptions, BusyReason, SuccessorResult


ADMISSION_LOCK_BUDGET_MS = repo.ADMISSION_LOCK_BUDGET_MS

DELETION_LOCK_BUDGET_MS = repo.DELETION_LOCK_BUDGET_MS

ROLLBACK_CODES = repo.ROLLBACK_CODES

BUSY_COPY = "This is taking longer than usual. Nothing was changed. Please try again in a moment."


def admission_budget_ms() -> float:
    return _budget("ADULT_GROUP_ADMISSION_BUDGET_MS", ADMISSION_LOCK_BUDGET_MS)


def deletion_budget_ms() -> float:
    return _budget("ADULT_GROUP_DELETION_BUDGET_MS", DELETION_LOCK_BUDGET_MS)


def _budget(name: str, default: int) -> float:
    try:
        value = float(settings.env(name) or "")
    except ValueError:
        return default
    return value if value == value and value != 0 else default


def busy(reason: BusyReason) -> Any:
    return fail.unavailable(BUSY_COPY, {"reason": reason})


def _sql_state(error: Any) -> str | None:
    if isinstance(error, dict):
        return str(error["code"]) if "code" in error else None
    code = getattr(error, "code", None)
    if code is None:
        code = pg_code(error)
    return str(code) if code is not None else None


def is_rolled_back(error: Any) -> bool:
    return _sql_state(error) in ROLLBACK_CODES


async def stripes_of(t: Db, user_ids: list[str]) -> list[int]:
    return await repo.stripes_of(t, list(dict.fromkeys(user_ids)))


async def acquire_stripes(t: Db, user_ids: list[str], mode: Literal["shared", "exclusive"], options: AcquireOptions) -> list[int]:
    clock = options.get("now") or (lambda: time.perf_counter() * 1000)
    stripes = await stripes_of(t, user_ids)
    previous = await repo.previous_timeout(t)
    deadline = clock() + options["budgetMs"]
    for stripe in stripes:
        remaining = deadline - clock()
        if remaining < 1:
            raise busy(options["reason"])
        ms = min(math.ceil(remaining), options["budgetMs"])
        try:
            await t.query(repo.SET_TIMEOUT, [f"{ms}ms"])
            sql, params = repo.shared_lock(stripe) if mode == "shared" else repo.exclusive_lock(stripe)
            await t.query(sql, params)
        except Exception as error:
            if _sql_state(error) == "55P03":
                raise busy(options["reason"]) from error
            raise
    await t.query(repo.SET_TIMEOUT, [previous])
    return stripes


async def succeed_or_archive(t: Db, conversation_id: str, leaving_user_id: str) -> SuccessorResult:
    following = await maybe_one(t, repo.ELIGIBLE_SUCCESSOR, [conversation_id, leaving_user_id])
    if following is not None:
        await t.query(repo.SUCCESSOR_OWNER, [conversation_id, following["userId"]])
        return {"archived": False, "owner": following["userId"]}
    await t.query(repo.ARCHIVE_MEMBERS, [conversation_id, leaving_user_id])
    await t.query(repo.ARCHIVE_CONVO, [conversation_id])
    return {"archived": True, "owner": None}


async def locked_adult_groups(t: Db, user_id: str) -> list[str]:
    rows = await t.query(repo.LOCKED_GROUPS, [user_id])
    return [row["id"] for row in rows]


async def settle_deleted_member(t: Db, user_id: str, conversation_ids: list[str]) -> None:
    for conversation_id in conversation_ids:
        owner = await maybe_one(t, repo.OWNER_OF, [conversation_id])
        if owner is not None and not owner["archived"] and owner["owner"] == user_id:
            await succeed_or_archive(t, conversation_id, user_id)
        await t.query(repo.LEAVE_MEMBER, [conversation_id, user_id])
