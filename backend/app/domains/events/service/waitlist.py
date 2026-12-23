from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.fields import MAX_SAFE
from app.core.isolate import for_each_isolated
from app.core.text import trim
from app.domains.accounts.service.first_join import record_registration_first_join
from app.domains.bookings.service.allocation import admit_notice_title
from app.domains.events.repo import waitlist as repo
from app.domains.events.service.events import event_span
from app.domains.events.service.pairing import on_entry_closing, pair_waiting_partner
from app.domains.events.service.registration_records import (
    HOLD_MS,
    OFFER_MS,
    add_event_student,
    cancel_pending_checkouts,
    lock_registration,
    notify_booker,
    notify_hosts,
    payer_name,
)
from app.domains.events.service.views import list_days, list_options, signup_state
from app.domains.payments.service.core import expire_checkouts
from app.domains.payments.service.direct import pay_line
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import ADMIT_COPY, HOLD_COPY

if TYPE_CHECKING:
    from app.domains.events.types import AdmitSize, EventOptionView, EventRow, EventSpan, InviteMessage, RegistrationRow, SpotGiven
    from app.domains.settlement.types import Effects


async def promote_event_waitlist(t: Db, event: EventRow) -> None:
    span = await event_span(t, event["id"])
    if not signup_state(event, span["firstStartsAt"] if span else None, ignore_deadline=True)["open"]:
        return
    waiting = await t.query(repo.WAITLIST_PROMOTE, [event["id"], event["creatorProviderId"]])
    for reg in waiting:
        option = next((o for o in await list_options(t, event) if o["id"] == reg["optionId"]), None)
        if option is None:
            continue
        if option["seatsLeft"] <= 0:
            continue
        division = option.get("division")
        if division and division.get("drawStatus") != "none":
            continue
        assert span is not None
        await give_event_spot(t, event, reg, option, span)


async def give_event_spot(t: Db, event: EventRow, reg: RegistrationRow, option: EventOptionView, span: EventSpan, admitted: bool = False) -> SpotGiven:
    price = option["currentPriceCents"]
    coach = first_name(event["creatorName"])
    self = not reg.get("playerId") or ((await maybe_one(t, repo.PLAYER_USER, [reg["playerId"]])) or {"userId": None})["userId"] == reg["bookedByUserId"]
    kid = first_name(reg["playerName"])
    tz = event["timezone"]
    if reg.get("payMethod") == "card":
        start = clock.ms(span["firstStartsAt"])
        now = clock.ms(clock.business_now())
        expires = clock.from_ms(min(start, max(now + HOLD_MS, min(now + OFFER_MS, start - 3_600_000))))
        await t.query(repo.GIVE_CARD_UPDATE, [reg["id"], price, expires])
        await add_event_student(t, event, reg["playerId"])
        keep_by = format_date_time(expires, tz)
        title = text.fill(ADMIT_COPY["noticeOffered"], coach=coach, title=event["title"]) if admitted else f"A spot opened: {event['title']}"
        await notify_booker(
            t,
            reg,
            "event.waitlist_offered",
            title,
            f"{reg['playerName']} · {option['label']}.{pay_line(price, event['creatorName'], 'card', keep_by) or f' Take it by {keep_by}.'}",
            f"event.offered:{reg['id']}",
        )
        return {"expires": expires}
    await t.query(repo.GIVE_CONFIRM_UPDATE, [reg["id"], price])
    await pair_waiting_partner(t, reg["id"])
    await add_event_student(t, event, reg["playerId"])
    await record_registration_first_join(t, reg["id"], reg["status"])
    if admitted:
        confirmed_title = f"{admit_notice_title(coach, kid, self, event['title'])} · {option['label']}."
    else:
        opened = ADMIT_COPY["openedYou"] if self else ADMIT_COPY["openedKid"]
        confirmed_title = f"{text.fill(opened.replace('{kid}', kid), title=event['title'])} · {option['label']}."
    confirmed_body = trim(pay_line(price, event["creatorName"], reg["payMethod"])) or f"{reg['playerName']} · {option['label']}."
    await notify_booker(t, reg, "event.waitlist_confirmed", confirmed_title, confirmed_body, f"event.waitlist_confirmed:{reg['id']}")
    await notify_hosts(
        t,
        event,
        "event.signup",
        f"{reg['playerName']} signed up for {event['title']}",
        f"{option['label']} (from the waitlist).{'' if reg['photoConsent'] else ' No photos.'}",
        dedupe=f"event.signup:{reg['id']}",
    )
    return {"expires": None}


async def admit_size(t: Db, event: EventRow, option_id: str, freed: set[str] | None = None, daily: bool = False) -> AdmitSize:
    free = freed if freed is not None else set()
    raw = await maybe_one(t, repo.ADMIT_OPTION, [option_id])
    if raw is None:
        raise fail.not_found("Option")
    days = [d for d in await list_days(t, event["id"]) if d["id"] in (raw["dayIds"] or []) and d["status"] == "scheduled"]
    busiest = max([d["seatsTaken"] - (1 if d["id"] in free else 0) for d in days]) if days else 0
    option_cap = raw["taken"] + 1 if raw["capacity"] is not None and raw["taken"] >= raw["capacity"] else None
    capacity = event["capacity"]
    event_cap = busiest + 1 if capacity is not None and busiest >= capacity else None
    size = max(raw["capacity"], raw["taken"] + 1) if raw["capacity"] is not None else max(event.get("capacity") or 0, busiest + 1)
    by_option = raw["capacity"] is not None and (option_cap is not None or event_cap is None) and not (daily and event_cap is not None)
    return {
        "option": option_cap,
        "event": event_cap,
        "size": size,
        "limit": raw["capacity"] if by_option else (capacity if capacity is not None else busiest),
        "taken": raw["taken"] if by_option else busiest,
    }


async def admit_registration(t: Db, registration_id: str) -> InviteMessage:
    locked = await lock_registration(t, registration_id)
    event, reg = locked["event"], locked["reg"]
    name = first_name(reg["playerName"])
    if reg["status"] != "waitlisted":
        raise fail.conflict(text.fill(ADMIT_COPY["notWaiting"], name=name), {"reason": "not_waiting"})
    span = await event_span(t, event["id"])
    if event["status"] != "published" or span is None or clock.ms(span["lastEndsAt"]) <= clock.ms(clock.business_now()):
        raise fail.conflict("This has ended or isn’t open.", {"reason": "not_open"})
    before = next((o for o in await list_options(t, event) if o["id"] == reg["optionId"]), None)
    if before is None:
        raise fail.not_found("Option")
    before_division = before.get("division")
    if before_division and before_division.get("drawStatus") != "none":
        raise fail.conflict("The draw is already made for this division.", {"reason": "draw_made"})
    result = await give_event_spot(t, event, reg, before, span, True)
    expires = result["expires"]
    payer = await payer_name(t, reg)
    return {
        "message": text.fill(ADMIT_COPY["untilToPay"], name=name, when=format_date_time(expires, event["timezone"]))
        if expires
        else text.fill(ADMIT_COPY["inTold"], name=name, payer=payer)
    }


async def let_go_held_registration(t: Db, user_id: str, registration_id: str) -> Effects:
    locked = await lock_registration(t, registration_id)
    event, reg = locked["event"], locked["reg"]
    if reg["bookedByUserId"] != user_id:
        raise fail.not_found("Sign-up")
    if reg["status"] != "held":
        raise fail.conflict(HOLD_COPY["notHeld"], {"reason": "not_held"})
    order_row = await maybe_one(t, repo.HELD_ORDER, [registration_id])
    order_id = order_row["orderId"] if order_row and order_row["orderId"] is not None else None
    released = await t.query(repo.RELEASE_HELD, [registration_id, order_id])
    effects: Effects = {"refunds": [], "charges": [], "checkouts": []}
    for r in released:
        effects["checkouts"].extend(await cancel_pending_checkouts(t, r["id"]))
        await on_entry_closing(t, r["id"])
    await promote_event_waitlist(t, event)
    return effects


async def _expire_hold(registration_id: str, pages: list[str]) -> None:
    async with tx() as t:
        locked = await lock_registration(t, registration_id)
        event, reg = locked["event"], locked["reg"]
        if not await t.query(repo.EXPIRE_ONE, [registration_id, clock.business_now()]):
            return
        pages.extend(await cancel_pending_checkouts(t, registration_id))
        await on_entry_closing(t, registration_id)
        order = await maybe_one(t, repo.HELD_ORDER, [registration_id])
        order_id = order["orderId"] if order else None
        siblings = await t.query(repo.EXPIRE_SIBLINGS, [order_id]) if order_id else []
        for sibling in siblings:
            pages.extend(await cancel_pending_checkouts(t, sibling["id"]))
            await on_entry_closing(t, sibling["id"])
        await notify_booker(
            t,
            reg,
            "event.expired",
            f"Spot released: {event['title']}",
            "The time to pay ran out, so the spot went to the next person. Sign up again any time.",
            f"event.expired:{order_id or registration_id}",
        )
        await promote_event_waitlist(t, event)


async def expire_registration_holds(db: Db) -> int:
    due = await db.query(repo.DUE_HOLDS, [clock.business_now()])
    pages: list[str] = []
    await for_each_isolated(due, "events.expire_hold_failed", lambda row: row["id"], lambda row: _expire_hold(row["id"], pages))
    await expire_checkouts(pages)
    return len(due)


async def freed_spot_text(t: Db, event: EventRow, reg: RegistrationRow, taking_day_ids: list[str] | None = None) -> str | None:
    taking = taking_day_ids if taking_day_ids is not None else []
    if reg.get("status") not in ("held", "confirmed", "offered"):
        return None
    waiter = await maybe_one(t, repo.FIRST_WAITER, [reg["optionId"]])
    if waiter is None:
        return None
    freed = {d for d in reg["dayIds"] if d not in taking}
    option = next((o for o in await list_options(t, event, None, freed) if o["id"] == reg["optionId"]), None)
    if option is None:
        return None
    days = await list_days(t, event["id"])
    event_cap = event["capacity"] if event["capacity"] is not None else MAX_SAFE
    covered = [d for d in days if d["id"] in option["dayIds"] and d["status"] == "scheduled"]
    day_room = (
        min([event_cap - d["seatsTaken"] + (1 if d["id"] in freed else 0) - (1 if d["id"] in taking and d["id"] not in reg["dayIds"] else 0) for d in covered])
        if covered
        else 0
    )
    option_room = option["groupCapacity"] - (option["capacity"] - option["seatsLeft"]) if option["groupCapacity"] is not None else MAX_SAFE
    taken_row = await maybe_one(t, repo.TAKEN_EX_OPTION, [reg["optionId"], reg["id"]])
    taken = taken_row["n"] if taken_row else 0
    room = min(day_room, option["groupCapacity"] - taken if option["groupCapacity"] is not None else option_room)
    if room <= 0:
        return None
    price = option["currentPriceCents"]
    template = (
        ADMIT_COPY["freedFree"]
        if price <= 0
        else (
            ADMIT_COPY["freedOffered"]
            if waiter["payMethod"] == "card"
            else (ADMIT_COPY["freedPaySelf"] if waiter["payer"] == waiter["playerName"] else ADMIT_COPY["freedPay"])
        )
    )
    return text.fill(template, name=waiter["playerName"], group=option["label"], payer=waiter["payer"], amount=format_money(price))
