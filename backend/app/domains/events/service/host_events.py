from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, dry_run, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.domains.bookings.service import waitlist_preview
from app.domains.chat.service import threads
from app.domains.coaches.service import courts as courts_svc
from app.domains.coaches.service import profile as profile_svc
from app.domains.events.repo import commands as repo
from app.domains.events.schemas import MAX_EVENT_CAPACITY, MAX_OPTIONS
from app.domains.events.service import event_create as create_svc
from app.domains.events.service import events as events_svc
from app.domains.events.service import host_access as access
from app.domains.events.service import hosts as hosts_svc
from app.domains.events.service import invitations as invitations_svc
from app.domains.events.service import lists as lists_svc
from app.domains.events.service import views as views_svc
from app.domains.events.service import withdrawals as withdrawals_svc
from app.domains.events.service.cancel_question import camp_reason_text
from app.domains.events.service.event_create import MAX_DIVISION_CAPACITY
from app.domains.events.service.perms import require_perms, require_role, with_effects
from app.domains.payments.service import payhow
from app.shared import time as time_lib

if TYPE_CHECKING:
    from app.core.paging import PageRequest
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import MovingIn
    from app.domains.events.schemas import CancelReason, EventChanges, EventKindFilter, HostingScope, NewEvent
    from app.domains.events.types import (
        AudienceChoice,
        CampDefaults,
        CancelledEvent,
        CancelPreview,
        EffectResult,
        EventDetail,
        HostCourt,
        HostingList,
        NewEventDefaults,
        SavedWaiver,
        UpdatedEvent,
    )


async def get_event_defaults(db: Db, actor: Actor) -> NewEventDefaults:
    provider = await profile_svc.require_provider(db, actor["providerId"]) if actor["providerId"] else None
    blocked = create_svc.create_blocker(provider)
    last_waiver = await maybe_one(db, repo.LAST_WAIVER_SQL, [provider["id"]]) if provider else None
    audiences: list[AudienceChoice] = []
    for value in ("adults", "juniors", "all"):
        b = provider and create_svc.audience_blocker(provider, value)
        audiences.append({"value": value, "allowed": bool(provider) and not b, "reason": b.reason if b else None, "message": b.message if b else None})
    tz = provider["timezone"] if provider else "America/Los_Angeles"
    default_court = await maybe_one(db, repo.DEFAULT_COURT_SQL, [provider["id"]]) if provider else None
    week = time_lib.default_camp_week(time_lib.today_in(tz))
    camp: CampDefaults = {"startDate": week["startDate"], "endDate": week["endDate"], "weekdays": [1, 2, 3, 4, 5], "startTime": "09:00", "endTime": "12:00"}
    courts: list[HostCourt] = (
        [{"id": c["id"], "name": c["name"], "address": c["address"]} for c in await courts_svc.list_courts(db, provider["id"], active_only=True)]
        if provider
        else []
    )
    return {
        "canCreate": not blocked,
        "reason": blocked.reason if blocked else None,
        "message": blocked.message if blocked else None,
        "audiences": audiences,
        "methodChoices": (await payhow.get_pay_how(db, provider["id"]))["methodChoices"] if provider else [],
        "lastWaiverBody": last_waiver["body"] if last_waiver else None,
        "timezone": tz,
        "timezoneText": time_lib.time_zone_text(tz),
        "camp": camp,
        "courts": courts,
        "defaultCourtId": default_court["id"] if default_court else None,
        "limits": {"maxCapacity": MAX_EVENT_CAPACITY, "maxOptions": MAX_OPTIONS, "maxDivisionCapacity": MAX_DIVISION_CAPACITY},
    }


async def create_event(db: Db, coach: str, actor: Actor, event: NewEvent) -> EventDetail:
    async with tx() as t:
        event_id = await create_svc.create_event(t, coach, actor["userId"], event)
    return await access.event_detail_for(db, event_id, {"role": "creator", "status": "accepted"})


async def get_hosted_event(db: Db, actor: Actor, event_id: str) -> EventDetail:
    found = await require_role(db, actor, event_id, "invitee")
    return await access.event_detail_for(db, event_id, found["access"], actor["userId"])


async def update_event(db: Db, actor: Actor, event_id: str, changes: EventChanges) -> UpdatedEvent:
    found = await require_role(db, actor, event_id, "creator", "canEditEvent")
    async with tx() as t:
        notified = await access.apply_event_update(t, event_id, changes)
    return {**(await access.event_detail_for(db, event_id, found["access"])), "notified": notified}


async def preview_event_update(db: Db, actor: Actor, event_id: str, changes: EventChanges) -> MovingIn:
    await require_role(db, actor, event_id, "creator", "canEditEvent")

    async def go(t: Db) -> MovingIn:
        before = await t.query(repo.WAITLISTED_BEFORE_SQL, [event_id])
        await access.apply_event_update(t, event_id, changes)
        return await waitlist_preview.moving_in(t, "event_registrations", before)

    return await dry_run(go)


async def delete_event(db: Db, actor: Actor, event_id: str) -> None:
    await require_role(db, actor, event_id, "creator", "canDelete")
    async with tx() as t:
        event = await events_svc.require_event_row(t, event_id, for_update=True)
        if event["status"] != "draft" and (await views_svc.signup_count(t, event_id))["any"]:
            raise fail.forbidden("That isn’t possible right now.", {"reason": "not_allowed"})
        await t.query(repo.DELETE_EVENT_SQL, [event_id])


async def publish_event(db: Db, actor: Actor, event_id: str) -> EventDetail:
    found = await require_role(db, actor, event_id, "creator")
    if found["event"]["status"] == "published":
        return await access.event_detail_for(db, event_id, found["access"])
    if found["event"]["status"] != "draft":
        raise fail.forbidden("That isn’t possible right now.", {"reason": "not_allowed"})
    await _refuse_incomplete(db, event_id)
    now = clock.business_now()
    if await maybe_one(db, repo.FUTURE_DAY_SQL, [event_id, now]) is None:
        raise fail.bad_request("Add a day in the future before publishing.", {"reason": "schedule_empty"})

    async def go(t: Db) -> str | None:
        await events_svc.require_event_row(t, event_id, for_update=True)
        await _refuse_incomplete(t, event_id)
        if await maybe_one(t, repo.FUTURE_DAY_SQL, [event_id, now]) is None:
            raise fail.bad_request("Add a day in the future before publishing.", {"reason": "schedule_empty"})
        flipped = await t.query(repo.PUBLISH_FLIP_SQL, [event_id])
        if not flipped:
            return None
        waiting = await t.query(repo.PUBLISH_WAITING_SQL, [event_id])
        for w in waiting:
            await invitations_svc.deliver_waiting_events(t, flipped[0]["providerId"], w["userId"], [w["inviteId"]])
        return await threads.create_thread_rows_in_tx(
            t,
            {
                "kind": "event",
                "providerId": flipped[0]["providerId"],
                "title": flipped[0]["title"],
                "audience": flipped[0]["audience"],
                "column": "event_id",
                "value": event_id,
            },
        )

    async with tx() as t:
        thread_id = await go(t)
    if thread_id:
        await threads.settle_aliases(thread_id)
    return await access.event_detail_for(db, event_id, found["access"])


async def _refuse_incomplete(db: Db, event_id: str) -> None:
    missing = await events_svc.missing_fields(db, event_id)
    if missing:
        raise fail.bad_request(" ".join(sentence for _, sentence in missing), {"reason": "incomplete", "missing": [key for key, _ in missing]})
    event = await events_svc.require_event_row(db, event_id)
    top = await maybe_one(db, repo.PUBLISH_TOP_PRICE, [event_id])
    await payhow.check_methods(db, event["creatorProviderId"], top["top"] if top and top["top"] else 0, event["methods"])


async def cancel_event(db: Db, actor: Actor, event_id: str, wish: CancelReason) -> CancelledEvent:
    await require_perms(db, actor, event_id, "canCancel")
    seen = await access.preview_camp_cancel(event_id, None)
    if wish.version is not None and wish.version != seen["question"]["version"]:
        raise fail.conflict("Something changed. Check the list again.", {"reason": "version_changed", "preview": seen})
    if not seen["question"]["empty"] and not wish.reason_key and not wish.reason:
        raise AppError(
            "invalid_input",
            "Choose a reason first.",
            {"reason": "reason_required", "field": "reasonKey", "fields": [{"path": "reasonKey", "message": "Choose a reason first."}]},
        )
    reason = camp_reason_text(wish.reason, wish.reason_key, wish.note)

    async def go(t: Db) -> EffectResult:
        done = await withdrawals_svc.cancel_whole_event(t, await events_svc.require_event_row(t, event_id, for_update=True), reason)
        summary = "Cancelled. Everyone is told."
        return {
            "result": {"notified": done["notified"], "refundedCents": done["refundedCents"], "directRefunds": done["directRefunds"], "summary": summary},
            "effects": done["effects"],
        }

    return await with_effects(db, go)


async def preview_cancel_event(db: Db, actor: Actor, event_id: str) -> CancelPreview:
    found = await require_perms(db, actor, event_id, "canCancel")
    return await access.preview_camp_cancel(found["event"]["id"], None)


async def leave_event(db: Db, actor: Actor, event_id: str) -> None:
    found = await require_role(db, actor, event_id, "host")
    if found["access"]["role"] == "creator":
        raise fail.forbidden("The creator can’t leave their own event.", {"reason": "creator_only"})
    await hosts_svc.leave_event(db, found["event"], actor["userId"])


async def set_waiver(db: Db, actor: Actor, event_id: str, body: str) -> SavedWaiver:
    await require_role(db, actor, event_id, "creator", "canEditWaiver")

    async def go(t: Db) -> SavedWaiver:
        await t.query(repo.LOCK_EVENT_SQL, [event_id])
        rows = await t.query(repo.INSERT_WAIVER_SQL, [new_id("ewv"), event_id, body, actor["userId"]])
        return {"waiver": rows[0]}

    async with tx() as t:
        return await go(t)


async def list_hosted_events(db: Db, actor: Actor, scope: HostingScope, kind: EventKindFilter, page: PageRequest) -> HostingList:
    result = await lists_svc.hosting_events(db, actor, scope, kind, clock.fixture_business_now())
    items, cursor = page.cut(result["events"], lambda row: row["id"])
    return {"items": items, "nextCursor": cursor, "invites": result["invites"]}
