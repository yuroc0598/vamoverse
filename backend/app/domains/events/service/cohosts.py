from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, tx
from app.domains.events.service import host_access as access
from app.domains.events.service import hosts as hosts_svc
from app.domains.events.service.perms import require_role

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.types import EventDetail, EventHostView


async def invite_host(db: Db, actor: Actor, event_id: str, email: str | None, phone: str | None, user_id: str | None) -> EventHostView:
    found = await require_role(db, actor, event_id, "creator", "canManageHosts")
    async with tx() as t:
        return await hosts_svc.invite_host(t, found["event"], actor["userId"], email=email, phone=phone, user_id=user_id)


async def answer_host_invite(db: Db, actor: Actor, event_id: str, accept: bool) -> EventDetail | None:
    found = await require_role(db, actor, event_id, "invitee")
    status = await hosts_svc.respond_host(db, found["event"], actor["userId"], accept)
    if status == "declined":
        return None
    return await access.event_detail_for(db, event_id, {"role": "cohost", "status": status})


async def remove_host(db: Db, actor: Actor, event_id: str, host_id: str) -> None:
    found = await require_role(db, actor, event_id, "creator", "canManageHosts")
    await hosts_svc.remove_host(db, found["event"], host_id)


async def allow_host(db: Db, actor: Actor, event_id: str, host_id: str) -> EventDetail:
    found = await require_role(db, actor, event_id, "creator", "canManageHosts")
    await hosts_svc.allow_host(db, found["event"], host_id)
    return await access.event_detail_for(db, event_id, {"role": "cohost", "status": "accepted"})


async def deny_host(db: Db, actor: Actor, event_id: str, host_id: str) -> None:
    found = await require_role(db, actor, event_id, "creator", "canManageHosts")
    await hosts_svc.deny_host(db, found["event"], host_id)
