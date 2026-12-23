from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING

from app.core import settings, text
from app.core.db import Db, dry_run
from app.core.errors import fail
from app.domains.events.repo import commands as repo
from app.domains.events.repo import draws as draws_repo
from app.domains.events.service import draws as draws_svc
from app.domains.events.service import events as events_svc
from app.domains.events.service import view_calc as calc
from app.domains.events.service import views as views_svc
from app.domains.events.service import waitlist as waitlist_svc
from app.shared import format as money
from app.shared.wording import EVENT_COUNTS_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.schemas import EventChanges
    from app.domains.events.types import (
        CancelPreview,
        DayCancelOutcome,
        DivisionRow,
        DrawView,
        EventCancelOutcome,
        EventDetail,
        EventRow,
        HostAccess,
        HostPerms,
        PartnerInvite,
    )


async def event_detail_for(db: Db, event_id: str, access: HostAccess) -> EventDetail:
    return await event_detail(db, event_id, access, settings.app_url())


async def event_detail(db: Db, event_id: str, access: HostAccess, app_url: str) -> EventDetail:
    e = await events_svc.get_event_row(db, event_id)
    assert e is not None
    days = await views_svc.list_days(db, event_id)
    counts = await views_svc.signup_count(db, event_id)
    invited = access["status"] == "invited"
    permissions = views_svc.permissions_for(access, e, counts["any"])
    options = []
    for o in await views_svc.list_options(db, e, days):
        if o["division"]:
            o = {**o, "division": {**o["division"], "drawLinkLabel": calc.draw_link_label(o["division"]["drawStatus"], permissions["canRunDraw"])}}
        options.append(o)
    texts = [text.fill(EVENT_COUNTS_COPY["signedUp"], n=str(counts["confirmed"]))]
    if counts["held"]:
        texts.append(text.fill(EVENT_COUNTS_COPY["paying"], n=str(counts["held"])))
    if counts["waitlisted"]:
        texts.append(text.fill(EVENT_COUNTS_COPY["waiting"], n=str(counts["waitlisted"])))
    if counts["owedCents"]:
        texts.append(text.fill(EVENT_COUNTS_COPY["notPaid"], amount=money.format_money(counts["owedCents"])))
    return {
        "event": await views_svc.to_event_view(db, e),
        "days": days,
        "options": options,
        "hosts": await views_svc.list_hosts(db, event_id),
        "waiver": None if invited else await views_svc.current_waiver(db, event_id),
        "myRole": "pending_host_approval" if access["status"] == "pending_host_approval" else ("invited" if invited else access["role"]),
        "permissions": permissions,
        "counts": {
            "confirmed": counts["confirmed"],
            "held": counts["held"],
            "waitlisted": counts["waitlisted"],
            "owedCents": counts["owedCents"],
            "text": " · ".join(texts),
        },
        "shareUrl": f"{app_url}/e/{event_id}",
        "priceFromCents": calc.price_from(options),
    }


async def partner_invite(db: Db, event_id: str, code: str | None) -> PartnerInvite | None:
    if not code:
        return None
    rows = await db.query(repo.PARTNER_INVITE_SQL, [code, event_id])
    row = rows[0] if rows else None
    if row is None:
        return None
    valid = not row["partnerId"] and row["status"] in ("held", "confirmed")
    return {
        "optionId": row["optionId"],
        "optionLabel": row["optionLabel"],
        "partnerName": draws_svc.public_name(row["name"]),
        "valid": valid,
    }


async def preview_cancel(run: Callable[[Db, EventRow], Awaitable[DayCancelOutcome | EventCancelOutcome]], event_id: str) -> CancelPreview:
    async def go(t: Db) -> CancelPreview:
        outcome = await run(t, await events_svc.require_event_row(t, event_id, for_update=True))
        return {
            "notified": outcome["notified"],
            "refundedCents": outcome["refundedCents"],
            "directRefunds": outcome["directRefunds"],
            "summary": outcome["refundsLine"],
        }

    return await dry_run(go)


async def apply_event_update(t: Db, event_id: str, changes: EventChanges) -> int:
    count = await events_svc.update_event(t, await events_svc.require_event_row(t, event_id, for_update=True), changes)
    await waitlist_svc.promote_event_waitlist(t, await events_svc.require_event_row(t, event_id))
    return count


async def host_perms(db: Db, actor: Actor | None, event_id: str) -> HostPerms:
    event = await events_svc.require_event_row(db, event_id)
    access = await views_svc.host_access(db, event_id, actor["userId"]) if actor else None
    perms = views_svc.permissions_for(access, event, (await views_svc.signup_count(db, event_id))["any"])
    return {"event": event, "isHost": access is not None and access["status"] == "accepted", "perms": perms}


async def require_draw_perm(db: Db, actor: Actor, event_id: str, can: str) -> HostPerms:
    p = await host_perms(db, actor, event_id)
    if not p["isHost"]:
        raise fail.not_found("Event")
    if not p["perms"][can]:
        raise fail.forbidden("That isn’t possible right now.", {"reason": "not_allowed"})
    return p


async def view_draw(db: Db, actor: Actor | None, event_id: str, option_id: str) -> DrawView:
    d = await draws_svc.require_division(db, option_id)
    if d["eventId"] != event_id:
        raise fail.not_found("Draw")
    p = await host_perms(db, actor, event_id)
    if p["event"]["status"] == "draft" and not p["isHost"]:
        raise fail.not_found("Draw")
    if actor:
        rows = await db.query(draws_repo.OWN_REGISTRATIONS, [option_id, actor["userId"]])
        own = [r["id"] for r in rows]
    else:
        own = []
    return await draws_svc.draw_view(
        db,
        d,
        {"isHost": p["isHost"], "ownRegistrationIds": own, "canRunDraw": p["perms"]["canRunDraw"], "canScore": p["perms"]["canScore"]},
    )


async def division_for(db: Db, actor: Actor, option_id: str, can: str) -> DivisionRow:
    d = await draws_svc.require_division(db, option_id)
    await require_draw_perm(db, actor, d["eventId"], can)
    return d
