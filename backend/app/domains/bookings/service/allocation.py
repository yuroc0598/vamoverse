from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.isolate import for_each_isolated
from app.domains.accounts.service.first_join import record_booking_first_join
from app.domains.accounts.service.players import get_player
from app.domains.bookings.repo import allocation as repo
from app.domains.bookings.repo import records as booking_repo
from app.domains.bookings.service.eligibility import check_eligibility
from app.domains.bookings.service.prepaid import can_use_prepaid_for_booking, prepaid_payment_block, take_prepaid_lesson
from app.domains.bookings.service.records import (
    HOLD_MS,
    OFFER_MS,
    as_dt,
    assert_not_started,
    choice_of,
    get_booking,
    invite_expiry,
    lock_booking,
    lock_own_booking,
    lock_session,
    no_effects,
    notify_booker,
    notify_provider,
    one_on_one_clash,
    seat_genders,
    set_choice,
    when,
)
from app.domains.bookings.service.settling import cancel_pending_checkouts
from app.domains.payments.service.core import create_checkout_payment, default_payment_method, expire_checkouts
from app.domains.payments.service.direct import pay_line
from app.domains.schedule.service.sessions import require_session
from app.domains.schedule.service.virtual import release_empty_virtual
from app.shared.names import first_name
from app.shared.pay_methods import collection_of
from app.shared.time import format_date_time
from app.shared.wording import ADMIT_COPY, HOLD_COPY, ORDER_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import Admitted, Allocation, Booking, BookingStatus, GivenSpot, PaymentStatus, PlaceOrder
    from app.domains.payments.types import NewPayment, PayChoice
    from app.domains.schedule.types import SessionView
    from app.domains.settlement.types import Effects


def offer_expiry(session: SessionView, now: int | None = None) -> datetime:
    if now is None:
        now = clock.ms(clock.now())
    start = clock.ms(as_dt(session["startsAt"]))
    return clock.from_ms(min(start, max(now + HOLD_MS, min(now + OFFER_MS, start - 3_600_000))))


async def decide_allocation(
    t: Db, session: SessionView, choice: PayChoice, payer_user_id: str, hold_status: Literal["held", "invited", "offered"]
) -> Allocation:
    def confirmed(payment_status: PaymentStatus) -> Allocation:
        return {"status": "confirmed", "paymentStatus": payment_status, "packagePurchaseId": None, "expiresAt": None, "checkout": None}

    if session["priceCents"] <= 0:
        return confirmed("none")
    collection = collection_of(pay_method=choice["payMethod"], card_timing=choice["cardTiming"])
    if collection == "none":
        raise fail.bad_request("Choose how you’ll pay.", {"reason": "method_required"})
    if collection == "direct":
        return confirmed("due")
    expires_at = clock.from_ms(clock.ms(clock.now()) + HOLD_MS) if hold_status == "held" else offer_expiry(session)
    if collection == "card_after" and await default_payment_method(t, payer_user_id):
        return confirmed("due")
    return {
        "status": hold_status,
        "paymentStatus": "due",
        "packagePurchaseId": None,
        "expiresAt": expires_at,
        "checkout": "booking" if collection == "card_now" else "card_setup",
    }


async def apply_allocation(t: Db, booking_id: str, session: SessionView, booked_by_user_id: str, a: Allocation, order: PlaceOrder | None = None) -> str | None:
    before: str | None = None
    if a["status"] == "confirmed":
        found = await maybe_one(t, repo.APPLY_BEFORE, [booking_id])
        before = found["status"] if found else None
    await t.query(repo.APPLY_UPDATE, [booking_id, a["status"], a["paymentStatus"], a["packagePurchaseId"], a["expiresAt"]])
    if a["status"] == "confirmed":
        await record_booking_first_join(t, booking_id, before)
    if a["paymentStatus"] == "credit" or a["paymentStatus"] == "none":
        await set_choice(t, booking_id, {"payMethod": None, "cardTiming": None})
    if not a["checkout"] or a["status"] != "held":
        return None
    payment: NewPayment = {
        "providerId": session["providerId"],
        "payerUserId": booked_by_user_id,
        "purpose": a["checkout"],
        "amountCents": session["priceCents"] if a["checkout"] == "booking" else 0,
        "bookingId": booking_id,
        "orderId": order["id"] if order else None,
    }
    if order and a["checkout"] == "booking":
        payment["processingFeeCents"] = order["feeShareCents"]
    return await create_checkout_payment(t, payment)


async def use_prepaid_on_booking(t: Db, booking_id: str, payer_user_id: str) -> None:
    locked = await lock_booking(t, booking_id)
    session: SessionView = locked["session"]
    booking: Booking = locked["booking"]
    if booking["bookedByUserId"] != payer_user_id:
        raise fail.not_found("Booking")
    if booking["paymentStatus"] == "credit":
        return
    if not can_use_prepaid_for_booking(booking, session):
        raise fail.conflict("Prepaid can only be used for one eligible unpaid private lesson.", {"reason": "prepaid_not_eligible"})
    blocked = await prepaid_payment_block(t, booking_id)
    if blocked:
        raise fail.conflict("There’s already a payment for this lesson in progress.", {"reason": blocked})
    purchase_id = await take_prepaid_lesson(t, payer_user_id, session)
    await t.query(repo.USE_CREDIT_UPDATE, [booking_id, purchase_id])


def outcome_message(status: BookingStatus, session: SessionView, checkout: str | None, choice: PayChoice) -> str:
    if status == "confirmed":
        return f"You’re booked for {session['title']}."
    if status == "waitlisted":
        return "It’s full, so you’re on the waitlist. Nothing is charged unless a spot opens, and we’ll let you know the moment one does."
    if status == "requested":
        return f"Request sent. {session['providerName']} will confirm your spot."
    if status == "invited":
        return "Added. The player will be asked to confirm."
    if checkout is None:
        return "Saved."
    if collection_of(pay_method=choice["payMethod"], card_timing=choice["cardTiming"]) == "card_now":
        return "Complete payment to confirm your spot."
    return "Save a card to confirm. You’ll be charged after the session."


async def promote_waitlist(t: Db, session: SessionView) -> None:
    if await release_empty_virtual(t, session["providerId"], session["id"]):
        return
    if session["status"] != "scheduled" or clock.ms(as_dt(session["startsAt"])) <= clock.ms(clock.business_now()):
        return
    if await one_on_one_clash(t, session):
        return
    waiting = await t.query(repo.PROMOTE_WAITING, [session["id"], session["providerId"]])
    given: list[GivenSpot] = []
    for candidate in waiting:
        genders = await seat_genders(t, session["id"])
        if len(genders) >= session["capacity"]:
            break
        player = await get_player(t, candidate["playerId"]) if candidate["playerId"] else None
        if player is None or not check_eligibility(session, player, len([g for g in genders if g == player["gender"]]))["ok"]:
            continue
        given.append({"candidate": candidate, "allocation": await _give_spot(t, session, candidate, False, False)})
    await _tell_families(t, session, given)


async def _tell_families(t: Db, session: SessionView, given: list[GivenSpot]) -> None:
    families: dict[str, list[GivenSpot]] = {}
    for g in given:
        families.setdefault(g["candidate"]["bookedByUserId"], []).append(g)
    for user_id, items in families.items():
        waiting_kids = [r["name"] for r in await t.query(repo.WAITING_KIDS, [session["id"], user_id])]
        waiting_first = [first_name(name) for name in waiting_kids]
        if len(items) == 1 and not waiting_kids:
            await _tell_spot(t, session, items[0]["candidate"], items[0]["allocation"])
            continue
        names = [first_name(g["candidate"]["playerName"]) for g in items]
        name_text = names[0] if len(names) == 1 else f"{', '.join(names[:-1])}{ORDER_COPY['and']}{names[-1]}"
        title = text.fill(ORDER_COPY["spotOpenedFor"] if len(items) == 1 else ORDER_COPY["spotsOpenedFor"], title=session["title"], names=name_text)
        offered = next((g for g in items if g["allocation"]["status"] != "confirmed"), None)
        if offered:
            offer_expires = offered["allocation"]["expiresAt"]
            assert offer_expires is not None
            keep_by = format_date_time(offer_expires, session["timezone"])
            if len(items) > 1:
                body = text.fill(ORDER_COPY["takeThemBy"], when=when(session), keepBy=keep_by)
            else:
                body = text.fill(ORDER_COPY["takeBy"], when=when(session), keepBy=keep_by)
        else:
            body = text.fill(ORDER_COPY["youreIn"], when=when(session))
        if waiting_first:
            template = ORDER_COPY["stillWaitingOne"] if len(waiting_first) == 1 else ORDER_COPY["stillWaitingMany"]
            still = f" {text.fill(template, names=ORDER_COPY['and'].join(waiting_first))}"
        else:
            still = ""
        await notify_booker(t, items[0]["candidate"], "waitlist.offered" if offered else "waitlist.confirmed", title, f"{body}{still}")


async def _give_spot(t: Db, session: SessionView, candidate: Booking, admitted: bool = False, tell: bool = True) -> Allocation:
    allocation = await decide_allocation(t, session, choice_of(candidate), candidate["bookedByUserId"], "offered")
    await apply_allocation(t, candidate["id"], session, candidate["bookedByUserId"], allocation)
    if tell:
        await _tell_spot(t, session, candidate, allocation, admitted)
    return allocation


async def _tell_spot(t: Db, session: SessionView, candidate: Booking, allocation: Allocation, admitted: bool = False) -> None:
    coach = first_name(session["providerName"])
    if not candidate["playerId"]:
        self = True
    else:
        owner = await maybe_one(t, booking_repo.PLAYER_USER_BY_ID, [candidate["playerId"]])
        self = owner is not None and owner["userId"] == candidate["bookedByUserId"]
    if allocation["status"] == "confirmed":
        cand_choice = choice_of(candidate)
        owes = allocation["paymentStatus"] == "due" and collection_of(pay_method=cand_choice["payMethod"], card_timing=cand_choice["cardTiming"]) == "direct"
        title = (
            admit_notice_title(coach, first_name(candidate["playerName"]), self, session["title"])
            if admitted
            else f"A spot opened: you’re in {session['title']}"
        )
        await notify_booker(
            t,
            dict(candidate),
            "waitlist.confirmed",
            title,
            f"{candidate['playerName']} · {when(session)}.{pay_line(session['priceCents'], session['providerName'], candidate['payMethod']) if owes else ''}",
        )
    else:
        expires_at = allocation["expiresAt"]
        assert expires_at is not None
        keep_by = format_date_time(expires_at, session["timezone"])
        card = pay_line(session["priceCents"], session["providerName"], "card", keep_by) if allocation["checkout"] == "booking" else ""
        title = text.fill(ADMIT_COPY["noticeOffered"], coach=coach, title=session["title"]) if admitted else f"A spot opened in {session['title']}"
        await notify_booker(t, dict(candidate), "waitlist.offered", title, f"{candidate['playerName']} · {when(session)}.{card or f' Take it by {keep_by}.'}")


def admit_max(kind: str) -> Literal[1] | Literal[40] | Literal[4]:
    if kind == "private" or kind == "hitting":
        return 1
    if kind == "semi_private":
        return 4
    return 40


async def admit_booking(t: Db, provider_id: str, booking_id: str) -> Admitted:
    owned = await maybe_one(t, repo.ADMIT_OWNED, [booking_id, provider_id])
    if owned is None:
        raise fail.not_found("Booking")
    locked = await lock_session(t, owned["sessionId"])
    candidate = await maybe_one(t, repo.ADMIT_CANDIDATE, [booking_id])
    if candidate is None or candidate["status"] != "waitlisted":
        raise fail.conflict(text.fill(ADMIT_COPY["notWaiting"], name=first_name(owned["playerName"])), {"reason": "not_waiting"})
    if locked["status"] != "scheduled":
        raise fail.conflict("This session was cancelled.")
    assert_not_started(locked)
    taken = len(await seat_genders(t, locked["id"]))
    maximum = admit_max(locked["kind"])
    if taken >= locked["capacity"] and taken + 1 > maximum:
        raise fail.conflict(
            "A private lesson is for one player." if maximum == 1 else f"This kind of lesson is up to {maximum} players.", {"reason": "capacity_max"}
        )
    allocation = await _give_spot(t, locked, candidate, True)
    name = first_name(candidate["playerName"])
    payer_row = await maybe_one(t, booking_repo.USER_NAME_BY_ID, [candidate["bookedByUserId"]])
    payer = payer_row["name"] if payer_row else candidate["playerName"]
    if allocation["status"] == "confirmed":
        message = text.fill(ADMIT_COPY["inTold"], name=name, payer=payer)
    else:
        offer_expires = allocation["expiresAt"]
        assert offer_expires is not None
        message = text.fill(ADMIT_COPY["untilToPay"], name=name, when=format_date_time(offer_expires, locked["timezone"]))
    return {"message": message}


def admit_notice_title(coach: str, kid: str, self: bool, title: str) -> str:
    template = ADMIT_COPY["noticeIn"] if self else ADMIT_COPY["noticeInKid"]
    return text.fill(text.fill_all(text.fill(template, coach=coach), kid=kid), title=title)


async def refresh_offer_deadlines(t: Db, session: SessionView) -> None:
    await t.query(repo.REFRESH_INVITED, [session["id"], invite_expiry(session)])
    await t.query(repo.REFRESH_OFFERED, [session["id"], offer_expiry(session)])


async def decline_request(t: Db, provider_id: str, booking_id: str) -> Booking:
    booking = await lock_own_booking(t, provider_id, booking_id)
    if booking["status"] != "requested":
        raise fail.conflict("This request was already handled.")
    session = await require_session(t, booking["sessionId"])
    await t.query(repo.DECLINE_UPDATE, [booking_id])
    await notify_booker(
        t,
        dict(booking),
        "booking.declined",
        f"Not this time: {session['title']}",
        f"{session['providerName']} suggests a different session for you. Check their page for other times.",
    )
    updated = await get_booking(t, booking_id)
    assert updated is not None
    return updated


async def let_go_held_booking(t: Db, user_id: str, booking_id: str) -> Effects:
    locked = await lock_booking(t, booking_id)
    session: SessionView = locked["session"]
    booking: Booking = locked["booking"]
    if booking["bookedByUserId"] != user_id:
        raise fail.not_found("Booking")
    if booking["status"] != "held":
        raise fail.conflict(HOLD_COPY["notHeld"], {"reason": "not_held"})
    released = await t.query(repo.LET_GO_EXPIRE, [booking["id"], booking.get("orderId")])
    effects: Effects = {**no_effects(), "checkouts": []}
    for r in released:
        effects["checkouts"].extend(await cancel_pending_checkouts(t, r["id"]))
    await promote_waitlist(t, session)
    return effects


async def expire_holds(db: Db) -> int:
    expired = await db.query(repo.EXPIRE_SELECT)
    status_before = {r["id"]: r["status"] for r in expired}
    pages: list[str] = []

    async def run(row: dict[str, Any]) -> None:
        async with tx() as t:
            session = await lock_session(t, row["sessionId"])
            updated = await t.query(repo.EXPIRE_UPDATE, [row["id"]])
            if not updated:
                return
            pages.extend(await cancel_pending_checkouts(t, row["id"]))
            siblings = await t.query(repo.EXPIRE_SIBLINGS, [updated[0]["orderId"]]) if updated[0]["orderId"] else []
            for sibling in siblings:
                pages.extend(await cancel_pending_checkouts(t, sibling["id"]))
            await notify_booker(
                t,
                updated[0],
                "booking.expired",
                f"Spot released: {session['title']}",
                "The time to confirm ran out, so the spot went to the next player. Book again any time.",
                f"order.expired:{updated[0]['orderId']}" if updated[0]["orderId"] else None,
            )
            if status_before.get(row["id"]) == "invited":
                date = format_date_time(session["startsAt"], session["timezone"], {"hour": None, "minute": None})
                await notify_provider(
                    t,
                    session,
                    "booking.unconfirmed",
                    f"{updated[0]['playerName']} didn’t confirm",
                    f"{updated[0]['playerName']} didn’t confirm {session['title']} on {date}, so the spot is open again.",
                    f"booking.unconfirmed:{row['id']}",
                )
            await promote_waitlist(t, session)

    await for_each_isolated(expired, "bookings.expire_failed", lambda row: row["id"], run)
    await expire_checkouts(pages)
    return len(expired)
