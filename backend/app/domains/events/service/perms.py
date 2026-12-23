from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING, Any, Literal

from app.core import text
from app.core.db import Db, tx
from app.core.errors import fail
from app.domains.events.service import events as events_svc
from app.domains.events.service import views as views_svc
from app.domains.settlement.service import settlement
from app.shared.wording import ERROR_REASONS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.types import EffectResult, Need, PermGrant, RoleGrant


Can = Literal[
    "canViewSignups",
    "canEditEvent",
    "canEditWaiver",
    "canPublish",
    "canCancel",
    "canDelete",
    "canManageHosts",
    "canManageMoney",
    "canMove",
    "canWithdraw",
    "canAttendance",
    "canMessage",
    "canExport",
    "canRunDraw",
    "canScore",
]

CREATOR_ONLY = ("canEditEvent", "canEditWaiver", "canPublish", "canCancel", "canDelete", "canManageHosts", "canManageMoney")


async def require_role(db: Db, actor: Actor, event_id: str, need: Need, can: Can | None = None) -> RoleGrant:
    event = await events_svc.require_event_row(db, event_id)
    access = await views_svc.host_access(db, event_id, actor["userId"])
    if access is None or (need != "invitee" and access["status"] != "accepted"):
        raise fail.not_found("Event")
    if need == "creator" and access["role"] != "creator":
        raise fail.forbidden(text.fill(ERROR_REASONS["creatorNamed"], name=event["creatorName"]), {"reason": "creator_only"})
    if can:
        perms = views_svc.permissions_for(access, event, (await views_svc.signup_count(db, event_id))["any"])
        if not perms[can]:
            raise fail.forbidden("That isn’t possible right now.", {"reason": "not_allowed"})
    return {"event": event, "access": access}


async def require_perms(db: Db, actor: Actor, event_id: str, can: Can) -> PermGrant:
    event = await events_svc.require_event_row(db, event_id)
    access = await views_svc.host_access(db, event_id, actor["userId"])
    if access is None or access["status"] != "accepted":
        raise fail.not_found("Event")
    perms = views_svc.permissions_for(access, event, (await views_svc.signup_count(db, event_id))["any"])
    if not perms[can]:
        creator_only = can in CREATOR_ONLY
        raise fail.forbidden(
            text.fill(ERROR_REASONS["creatorNamed"], name=event["creatorName"])
            if creator_only and access["role"] != "creator"
            else "That isn’t possible right now.",
            {"reason": "creator_only" if creator_only and access["role"] != "creator" else "not_allowed"},
        )
    return {"event": event, "access": access, "perms": perms}


async def with_effects(db: Db, fn: Callable[[Db], Awaitable[EffectResult]]) -> Any:
    async with tx() as t:
        out = await fn(t)
    await settlement.run_effects(db, out["effects"])
    return out["result"]
