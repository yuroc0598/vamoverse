from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Literal

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.accounts.service.first_join import record_booking_first_join
from app.domains.accounts.service.players import get_player
from app.domains.bookings.repo import allocation as repo
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.repo import records as booking_repo
from app.domains.bookings.service.booking_updates import post_confirm_update_or_system
from app.domains.bookings.service.booking_updates_waitlist import post_admit_update
from app.domains.bookings.service.eligibility import check_eligibility
from app.domains.bookings.service.join_updates import announce_join
from app.domains.bookings.service.links import booking_path
from app.domains.bookings.service.prepaid import can_use_prepaid_for_booking, prepaid_payment_block, take_prepaid_lesson
from app.domains.bookings.service.records import (
    HOLD_MS,
    OFFER_MS,
    as_dt,
    assert_not_started,
    booking_lite,
    dead_offer,
    expired_offer_tap_message,
    get_booking,
    lock_booking,
    lock_session,
    notify_booker,
    one_on_one_clash,
    seat_genders,
    set_choice,
    when,
)
from app.domains.bookings.service.running_place import let_in
from app.domains.bookings.service.series_span import span_text
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.service.core import create_checkout_payment, default_payment_method
from app.domains.payments.service.direct import pay_line
from app.domains.schedule.service.series_notice import lessons_noun
from app.domains.schedule.service.virtual import release_empty_virtual
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.pay_methods import collection_of
from app.shared.time import format_date_time
from app.shared.wording import ADMIT_COPY, BOOKING_COPY, ORDER_COPY, TOLD_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Player
    from app.domains.bookings.types import AddedSession, Admitted, Allocation, Booking, BookingStatus, GivenSpot, PaymentStatus, PlaceOrder
    from app.domains.payments.types import NewPayment, PayChoice
    from app.domains.schedule.types import SessionView


def offer_expiry(session: SessionView, now: int | None = None) -> datetime:
    if now is None:
        now = clock.ms(clock.business_now())
    start = clock.ms(as_dt(session["startsAt"]))
    return clock.from_ms(min(start, max(now + HOLD_MS, min(now + OFFER_MS, start - 3_600_000))))


def _charge_moment_passed(session: SessionView) -> bool:
    window = int(session.get("cancelWindowHours", 0))
    return clock.past_cutoff(clock.ms(clock.business_now()), clock.ms(as_dt(session["startsAt"])) - window * 3_600_000)


async def decide_allocation(
    t: Db, session: SessionView, choice: PayChoice, payer_user_id: str, hold_status: Literal["held", "invited", "offered"], *, weekly: bool = False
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
    if not weekly and choice["cardTiming"] == "day_before" and _charge_moment_passed(session):
        collection = "card_now"
    expires_at = clock.from_ms(clock.ms(clock.business_now()) + HOLD_MS) if hold_status == "held" else offer_expiry(session)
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
    if admitted:
        allocation: Allocation = {
            "status": "confirmed",
            "paymentStatus": "none" if session["priceCents"] <= 0 else "due",
            "packagePurchaseId": None,
            "expiresAt": None,
            "checkout": None,
        }
    else:
        allocation = {
            "status": "offered",
            "paymentStatus": "none",
            "packagePurchaseId": None,
            "expiresAt": offer_expiry(session),
            "checkout": None,
        }
    way = await let_in(t, session, candidate) if admitted else None
    await apply_allocation(t, candidate["id"], session, candidate["bookedByUserId"], allocation)
    if allocation["status"] == "offered" and candidate["priceCents"] != session["priceCents"]:
        await t.query(repo.SYNC_OFFER_PRICE, [candidate["id"], session["priceCents"]])
    if allocation["status"] == "confirmed":
        await t.query(repo.SYNC_SPOT_PRICE, [candidate["id"], session["priceCents"], session["cancelWindowHours"]])
    if tell:
        await _tell_spot(t, session, candidate, allocation, admitted, way)
    return allocation


async def _tell_spot(
    t: Db,
    session: SessionView,
    candidate: Booking,
    allocation: Allocation,
    admitted: bool = False,
    way: Literal["venmo", "zelle", "cash"] | None = None,
) -> None:
    coach = first_name(session["providerName"])
    if not candidate["playerId"]:
        self = True
    else:
        owner = await maybe_one(t, booking_repo.PLAYER_USER_BY_ID, [candidate["playerId"]])
        self = owner is not None and owner["userId"] == candidate["bookedByUserId"]
    if allocation["status"] == "confirmed":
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
            f"{candidate['playerName']} · {when(session)}.{pay_line(session['priceCents'], session['providerName'], way)}",
        )
        if admitted:
            await post_confirm_update_or_system(t, [booking_lite(candidate)], dict(session), "coach")
            await announce_join(t, candidate["id"])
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


async def admit_booking(t: Db, provider_id: str, booking_id: str, version: str | None = None, allow_over_limit: bool = False) -> Admitted:
    owned = await maybe_one(t, repo.ADMIT_OWNED, [booking_id, provider_id])
    if owned is None:
        raise fail.not_found("Booking")
    locked = await lock_session(t, owned["sessionId"])
    candidate_booking = await get_booking(t, booking_id)
    if dead_offer(candidate_booking, locked["started"]):
        assert candidate_booking is not None
        raise fail.conflict(expired_offer_tap_message(candidate_booking["playerName"]), {"reason": "offer_expired"})
    candidate = await maybe_one(t, repo.ADMIT_CANDIDATE, [booking_id])
    if candidate is None or candidate["status"] != "waitlisted":
        raise fail.conflict(text.fill(ADMIT_COPY["notWaiting"], name=first_name(owned["playerName"])), {"reason": "not_waiting"})
    if locked["status"] != "scheduled":
        raise fail.conflict("This session was cancelled.")
    assert_not_started(locked)
    taken = len(await seat_genders(t, locked["id"]))
    if version is not None:
        from app.domains.bookings.service import request_versions as versions

        parsed = versions.parse(version)
        if parsed is None or parsed.get("sid") != locked["id"] or parsed.get("seats") != taken or parsed.get("capacity") != locked["capacity"]:
            raise fail.conflict(
                "Who is on this class changed.",
                {"reason": "players_changed", "wouldMake": taken + 1, "priceCents": locked["priceCents"]},
            )
        if taken >= locked["capacity"] and not allow_over_limit:
            raise fail.conflict(
                f"{locked['title']} is full ({taken} of {locked['capacity']}).",
                {"reason": "class_full", "wouldMake": taken + 1, "priceCents": locked["priceCents"]},
            )
    maximum = admit_max(locked["kind"])
    if taken >= locked["capacity"] and taken + 1 > maximum:
        raise fail.conflict(
            "A private lesson is for one player." if maximum == 1 else f"This kind of lesson is up to {maximum} players.", {"reason": "capacity_max"}
        )
    await t.query(repo.SYNC_SPOT_PRICE, [booking_id, locked["priceCents"], locked["cancelWindowHours"]])
    allocation = await _give_spot(t, locked, candidate, True)
    seated = await get_booking(t, booking_id)
    assert seated is not None
    await post_admit_update(t, seated, locked)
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


async def notify_added_series(db: Db, first: SessionView, player: Player, added: list[AddedSession]) -> None:
    user_id = player.get("userId") or player.get("guardianUserId", "")
    rows = await db.query(commands_repo.SERIES_STARTS, [[a.get("sessionId") for a in added]])
    who = "you" if player.get("userId") == user_id else (first_name(player.get("displayName", "")))
    spanned = span_text([{"startsAt": r.get("startsAt")} for r in rows], first.get("timezone", ""))
    invited = sum(1 for a in added if a.get("status") == "invited")
    title = text.fill(
        TOLD_COPY["addedSeriesNotice"],
        coach=first.get("providerName", ""),
        who=who,
        n=str(len(added)),
        lessons=lessons_noun(first.get("kind", "private")),
        days=spanned.get("days", ""),
        range=spanned.get("range", ""),
    )
    body = text.trim(
        " ".join(
            [
                f"{format_money(first.get('priceCents', 0))} each." if first.get("priceCents", 0) > 0 else "",
                f"{text.fill(BOOKING_COPY['confirmAll'], n=str(invited))}." if invited else "",
            ]
        )
    )
    await enqueue(
        db,
        {
            "userId": user_id,
            "kind": "booking.invited" if invited else "booking.confirmed",
            "title": title,
            "body": body,
            "link": booking_path(added[0].get("bookingId") or ""),
            "dedupeKey": f"added-series:{first.get('offeringId')}:{player.get('id')}:{added[0].get('sessionId')}",
        },
    )


async def admit_existing_waiter(
    t: Db, session: SessionView, player: Player, version: str | None, allow_over_limit: bool, all_future: bool | None
) -> AddedSession | None:
    waiting = await t.query(commands_repo.EXISTING_SEAT, [session.get("id"), player.get("id")])
    if not waiting or waiting[0].get("status") != "waitlisted":
        return None
    if all_future and not allow_over_limit and len(await seat_genders(t, session["id"])) >= session["capacity"]:
        day = format_date_time(session["startsAt"], session.get("timezone", ""), {"weekday": None, "hour": None, "minute": None})
        return {
            "sessionId": session["id"],
            "status": "waitlisted",
            "bookingId": waiting[0]["id"],
            "startsAt": clock.iso(session["startsAt"]),
            "priceCents": session.get("priceCents"),
            "message": f"{player.get('displayName')} is still on the waitlist for {day}.",
        }
    await admit_booking(t, session.get("providerId", ""), waiting[0]["id"], None if all_future else version, allow_over_limit)
    seated = await get_booking(t, waiting[0]["id"])
    assert seated is not None
    return {
        "sessionId": session["id"],
        "status": seated.get("status"),
        "bookingId": seated.get("id"),
        "startsAt": clock.iso(session["startsAt"]),
        "priceCents": session.get("priceCents"),
    }
