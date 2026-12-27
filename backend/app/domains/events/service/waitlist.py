from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.fields import MAX_SAFE
from app.core.isolate import for_each_isolated
from app.domains.accounts.service.first_join import record_registration_first_join
from app.domains.bookings.service.allocation import admit_notice_title
from app.domains.events.repo import waitlist as repo
from app.domains.events.repo import withdrawals as cancel_repo
from app.domains.events.repo.registration_payments import RESTORE_INVITE
from app.domains.events.service import capacity as capacity_svc
from app.domains.events.service.events import event_span
from app.domains.events.service.pairing import on_entry_closing, pair_waiting_partner
from app.domains.events.service.registration_records import (
    add_event_student,
    cancel_pending_checkouts,
    held_invite_started,
    lock_registration,
    notify_booker,
    notify_hosts,
    payer_name,
    registration_view,
)
from app.domains.events.service.spot_terms import card_only, offer_end, own_span, signed_up_once, waiver_agreed
from app.domains.events.service.views import closed_message, list_days, list_options, signup_state
from app.domains.payments.service.core import expire_checkouts
from app.domains.payments.service.direct import pay_line
from app.domains.todo.repo import todo_completion as done_repo
from app.shared.events_format import no_days_text
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import ADMIT_COPY, HOLD_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.service.eligibility import IneligibleReason
    from app.domains.events.types import (
        AdmitSize,
        EventOptionView,
        EventRow,
        EventSpan,
        InviteMessage,
        RegistrationRow,
        RegistrationView,
        SpotGiven,
    )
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
        if not await capacity_svc.room_for_reg(t, reg):
            continue
        division = option.get("division")
        if division and division.get("drawStatus") != "none":
            continue
        assert span is not None
        await give_event_spot(t, event, reg, option, span)


async def give_event_spot(t: Db, event: EventRow, reg: RegistrationRow, option: EventOptionView, span: EventSpan, admitted: bool = False) -> SpotGiven:
    price = option["currentPriceCents"]
    coach = first_name(event["creatorName"])
    agreed = await waiver_agreed(t, event, reg)
    let_in_at = clock.business_now() if admitted else None
    if price > 0 or not agreed:
        by_card = agreed and card_only(event, price)
        expires = await offer_end(t, event, option, span)
        await t.query(repo.GIVE_CARD_UPDATE if by_card else repo.GIVE_CLAIM_UPDATE, [reg["id"], price, expires, let_in_at])
        if by_card:
            await add_event_student(t, event, reg["playerId"])
        keep_by = format_date_time(expires, event["timezone"])
        title = text.fill(ADMIT_COPY["noticeOffered"], coach=coach, title=event["title"]) if admitted else f"A spot opened: {event['title']}"
        cost = f" {format_money(price)}." if price > 0 else ""
        terms = pay_line(price, event["creatorName"], "card", keep_by) if by_card else f"{cost} Sign up by {keep_by}."
        await notify_booker(
            t, reg, "event.waitlist_offered", title, f"{reg['playerName']} · {option['label']}.{terms}", f"event.offered:{reg['id']}:{clock.ms(expires)}"
        )
        return {"expires": expires, "todo": "pay" if by_card else "sign up"}
    self = not reg.get("playerId") or ((await maybe_one(t, repo.PLAYER_USER, [reg["playerId"]])) or {"userId": None})["userId"] == reg["bookedByUserId"]
    kid = first_name(reg["playerName"])
    await t.query(repo.GIVE_FREE_UPDATE, [reg["id"], let_in_at])
    await pair_waiting_partner(t, reg["id"])
    await add_event_student(t, event, reg["playerId"])
    await record_registration_first_join(t, reg["id"], reg["status"])
    if admitted:
        confirmed_title = f"{admit_notice_title(coach, kid, self, event['title'])} · {option['label']}."
    else:
        opened = ADMIT_COPY["openedYou"] if self else ADMIT_COPY["openedKid"]
        confirmed_title = f"{text.fill(opened.replace('{kid}', kid), title=event['title'])} · {option['label']}."
    await notify_booker(
        t, reg, "event.waitlist_confirmed", confirmed_title, f"{reg['playerName']} · {option['label']}.", f"event.waitlist_confirmed:{reg['id']}"
    )
    await notify_hosts(
        t,
        event,
        "event.signup",
        f"{reg['playerName']} signed up for {event['title']}",
        f"{option['label']} (from the waitlist).{'' if reg['photoConsent'] else ' No photos.'}",
        dedupe=f"event.signup:{reg['id']}",
    )
    return {"expires": None, "todo": None}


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
    own = await own_span(t, event, before)
    if own is None or own[1] <= clock.ms(clock.business_now()):
        raise fail.conflict("This has ended or isn’t open.", {"reason": "not_open"})
    before_division = before.get("division")
    if before_division and before_division.get("drawStatus") != "none":
        raise fail.conflict("The draw is already made for this division.", {"reason": "draw_made"})
    result = await give_event_spot(t, event, reg, before, span, True)
    expires = result["expires"]
    payer = await payer_name(t, reg)
    return {
        "message": f"{name} has until {format_date_time(expires, event['timezone'])} to {result['todo']}."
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
    siblings = [r["id"] for r in await t.query(repo.HELD_SIBLINGS, [order_id, registration_id])] if order_id else []
    effects: Effects = {"refunds": [], "charges": [], "checkouts": []}
    expired_any = False
    for rid in [registration_id, *siblings]:
        settled = await _settle_abandoned(t, rid)
        effects["checkouts"].extend(settled[1])
        expired_any = expired_any or settled[0] == "expired"
    if expired_any:
        await promote_event_waitlist(t, event)
    return effects


async def _settle_abandoned(t: Db, registration_id: str) -> tuple[str, list[str]]:
    locked = await lock_registration(t, registration_id)
    reg = locked["reg"]
    if await _restore_open_invite(t, reg):
        pages = await cancel_pending_checkouts(t, registration_id)
        await on_entry_closing(t, registration_id)
        return "invited", pages
    released = await t.query(repo.RELEASE_HELD, [registration_id, None])
    pages: list[str] = []
    for r in released:
        pages.extend(await cancel_pending_checkouts(t, r["id"]))
        await on_entry_closing(t, r["id"])
    if reg["status"] == "held" and reg.get("offerExpiresAt") is not None and released:
        from app.domains.todo.service.invite_endings import write_invite_ended

        await write_invite_ended(t, "expire", registration_id=registration_id)
    return "expired", pages


async def _restore_open_invite(t: Db, reg: RegistrationRow) -> bool:
    offer = reg.get("offerExpiresAt")
    if reg.get("status") != "held" or offer is None or clock.ms(offer) <= clock.ms(clock.business_now()):
        return False
    if await held_invite_started(t, reg):
        return False
    await t.query(RESTORE_INVITE, [reg["id"]])
    await t.query(done_repo.DELETE_DONE_ITEM, [reg["bookedByUserId"], f"event_invite:{reg['id']}"])
    return True


def _due_under_lock(reg: RegistrationRow) -> bool:
    now = clock.ms(clock.business_now())
    if reg["status"] == "held":
        hold = reg.get("holdExpiresAt")
        if hold is None:
            return False
        if reg.get("offerExpiresAt") is not None:
            return clock.ms(hold) <= now
        return clock.ms(hold) < now
    if reg["status"] in ("offered", "invited"):
        offer = reg.get("offerExpiresAt")
        return offer is not None and clock.ms(offer) < now
    return False


async def _expire_hold(registration_id: str, pages: list[str]) -> None:
    async with tx() as t:
        locked = await lock_registration(t, registration_id)
        event, reg = locked["event"], locked["reg"]
        order = await maybe_one(t, repo.HELD_ORDER, [registration_id])
        order_id = order["orderId"] if order else None
        siblings = [r["id"] for r in await t.query(repo.HELD_SIBLINGS, [order_id, registration_id])] if order_id else []
        lead = await _settle_due_reg(t, reg, pages)
        any_expired = lead == "expired"
        if lead != "skipped":
            for sibling_id in siblings:
                sib = await lock_registration(t, sibling_id)
                any_expired = (await _settle_due_reg(t, sib["reg"], pages, collapse=True)) == "expired" or any_expired
        if lead == "expired":
            ran_out = "sign up" if reg["status"] == "invited" else "pay"
            again = "" if await rejoin_closed_by(t, event) else " Sign up again any time."
            await notify_booker(
                t,
                reg,
                "event.expired",
                f"Spot released: {event['title']}",
                f"The time to {ran_out} ran out, so the spot went to the next person.{again}",
                f"event.expired:{order_id or registration_id}",
            )
        if any_expired:
            await promote_event_waitlist(t, event)


async def _settle_due_reg(t: Db, reg: RegistrationRow, pages: list[str], collapse: bool = False) -> str:
    if collapse and reg["status"] == "held":
        if await _restore_open_invite(t, reg):
            pages.extend(await cancel_pending_checkouts(t, reg["id"]))
            await on_entry_closing(t, reg["id"])
            return "invited"
        if not await t.query(repo.EXPIRE_HELD_ONE, [reg["id"]]):
            return "skipped"
    else:
        if not _due_under_lock(reg):
            return "skipped"
        if await _restore_open_invite(t, reg):
            pages.extend(await cancel_pending_checkouts(t, reg["id"]))
            await on_entry_closing(t, reg["id"])
            return "invited"
        if not await t.query(repo.EXPIRE_ONE, [reg["id"], clock.business_now()]):
            return "skipped"
    pages.extend(await cancel_pending_checkouts(t, reg["id"]))
    await on_entry_closing(t, reg["id"])
    if reg["status"] == "invited" or (reg["status"] == "held" and reg.get("offerExpiresAt") is not None):
        from app.domains.todo.service.invite_endings import write_invite_ended

        await write_invite_ended(t, "expire", registration_id=reg["id"])
    return "expired"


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
    return text.fill(ADMIT_COPY["freedOffered"], name=waiter["playerName"], group=option["label"])


async def rejoin_closed_by(db: Db, event: EventRow) -> IneligibleReason | None:
    if event["kind"] != "camp":
        return None
    span = await event_span(db, event["id"])
    return signup_state(event, span["firstStartsAt"] if span else None)["reason"]


async def _entered_again(db: Db, reg: RegistrationRow) -> bool:
    return reg["playerId"] is not None and bool(await db.query(repo.OTHER_OPEN, [reg["optionId"], reg["playerId"], reg["id"]]))


async def can_join_again(db: Db, actor: Actor, event: EventRow, reg: RegistrationRow) -> bool:
    mine = reg["status"] == "expired" and reg["bookedByUserId"] == actor["userId"] and signed_up_once(reg)
    return mine and event["status"] == "published" and await rejoin_closed_by(db, event) is None and not await _entered_again(db, reg)


async def join_waitlist(db: Db, actor: Actor, reg_id: str) -> RegistrationView:
    async with tx() as t:
        locked = await lock_registration(t, reg_id)
        event, reg = locked["event"], locked["reg"]
        if reg["bookedByUserId"] != actor["userId"]:
            raise fail.not_found("Sign-up")
        if reg["status"] == "waitlisted":
            return await registration_view(t, reg_id)
        if reg["status"] != "expired":
            raise fail.conflict("Only an ended sign-up can join the waitlist.", {"reason": "not_ended"})
        if not signed_up_once(reg):
            raise fail.conflict("This invite is no longer open.", {"reason": "invite_closed"})
        if await _entered_again(t, reg):
            raise fail.conflict(f"{first_name(reg['playerName'])} already has a newer sign-up here.", {"reason": "already_registered"})
        if event["status"] in ("cancelled", "completed"):
            raise fail.conflict("This event is closed.", {"reason": "event_closed"})
        if not await t.query(cancel_repo.DAYS_STILL_ON, [reg["dayIds"]]):
            raise fail.conflict(f"{no_days_text(event['title'])} Nothing was booked or charged.", {"reason": "event_closed"})
        closed = await rejoin_closed_by(t, event)
        if closed:
            raise fail.forbidden(closed_message(event, closed), {"reason": closed})
        await t.query(repo.JOIN_WAITLIST, [reg_id])
        await promote_event_waitlist(t, event)
        return await registration_view(t, reg_id)
