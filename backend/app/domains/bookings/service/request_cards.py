from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal, cast

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.accounts.service.players import get_player
from app.domains.bookings.repo import requests as repo
from app.domains.bookings.service import prepaid as prepaid_svc
from app.domains.bookings.service import terms
from app.domains.bookings.service.booking_rule import rule_from
from app.domains.bookings.service.eligibility import quote_level_note
from app.domains.bookings.service.join_cards_many import JoinParts, assemble_join_card
from app.domains.bookings.service.quote_terms import session_terms
from app.domains.bookings.service.records import as_dt, get_booking, is_weekly
from app.domains.bookings.service.request_versions import mint_place_version, mint_quote_version, mint_roster_version
from app.domains.payments.service.payhow import pay_options_for
from app.domains.schedule.service.sessions import require_session

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking, BookingStatus, JoinCard, JoinQuote, RequestExtra, RosterRow, WaitPlace
    from app.domains.schedule.types import SessionView

Viewer = Literal["coach", "family"]


async def klass_counts(t: Db, session: SessionView) -> dict[str, int]:
    now = clock.business_now()
    booked = (await t.query(repo.SEAT_COUNT, [session["id"], now]))[0]["n"]
    held = (await t.query(repo.OFFERED_HELD, [session["id"], now]))[0]["n"]
    return {"booked": booked, "spotsLeft": max(0, session["capacity"] - booked), "offeredHeld": held}


async def wait_position(t: Db, session_id: str, booking_id: str) -> int:
    return (await t.query(repo.WAIT_POS, [session_id, booking_id]))[0]["pos"]


async def wait_count(t: Db, session_id: str) -> int:
    return (await t.query(repo.WAIT_COUNT, [session_id]))[0]["n"]


async def request_extra(t: Db, booking_id: str) -> RequestExtra:
    row = await maybe_one(t, repo.REQ_EXTRA, [booking_id])
    assert row is not None
    return row


async def block_closed(t: Db, booking: Booking, end_reason: str | None) -> bool:
    if end_reason:
        return False
    blocked = await maybe_one(t, repo.BLOCK_BETWEEN, [booking["providerId"], booking["bookedByUserId"]])
    if blocked is None:
        return False
    updated = await maybe_one(t, repo.BOOKING_UPDATED_AT, [booking["id"]])
    if updated is None:
        return False
    return clock.ms(as_dt(blocked["created_at"])) <= clock.ms(as_dt(updated["updated_at"])) + 60_000


async def player_photo(t: Db, player_id: str | None) -> str | None:
    if not player_id:
        return None
    row = await maybe_one(t, repo.PLAYER_PHOTO, [player_id])
    return row["photoUrl"] if row else None


async def open_invite_for(t: Db, session_id: str, player_id: str | None, exclude_booking_id: str) -> str | None:
    if not player_id:
        return None
    row = await maybe_one(t, repo.OPEN_INVITE_FOR, [session_id, player_id, exclude_booking_id])
    return row["id"] if row else None


def _no_wait_trace(booking: Booking, end: str | None) -> bool:
    return booking.get("waitlistedAt") is None and end is None


async def _join_request_state(t: Db, booking: Booking, session: SessionView, end: str | None) -> tuple[str, str | None, str | None]:
    superseded_by: str | None = None
    state: str
    end_reason: str | None = None
    if booking["status"] == "requested":
        if session["status"] != "scheduled":
            state, end_reason = "ended", "cancelled"
        elif session["started"]:
            state, end_reason = "ended", "started"
        else:
            state = "open"
    elif (booking["status"] == "confirmed" and end == "accepted") or (booking["status"] == "offered" and end == "accepted"):
        state = "accepted"
    elif booking["status"] == "waitlisted":
        state = "waitlisted"
    elif booking["status"] == "declined":
        state = "declined"
        if end is None and await block_closed(t, booking, end):
            end_reason = "blocked"
    elif booking["status"] == "withdrawn":
        state = "withdrawn"
        end_reason = "taken_back" if end == "taken_back" else ("removed" if end == "removed" else None)
    elif booking["status"] == "expired" and not _no_wait_trace(booking, end):
        state = "ended"
        if session["started"]:
            end_reason = "started"
        elif session["status"] != "scheduled":
            end_reason = "cancelled"
        elif end is None and await block_closed(t, booking, end):
            end_reason = "blocked"
        else:
            end_reason = "expired"
    elif booking["status"] == "superseded":
        state = "superseded"
        hit = await maybe_one(t, repo.SUPERSEDED_BY, [booking["id"]])
        superseded_by = hit["id"] if hit else None
        has_invite = await open_invite_for(t, session["id"], booking["playerId"], booking["id"])
        end_reason = "invite_sent" if end == "invite_sent" or has_invite else "changed"
    elif booking["status"] == "cancelled":
        state = "ended"
        end_reason = "cancelled" if session["status"] != "scheduled" else None
    else:
        raise fail.not_found("Request")
    return state, end_reason, superseded_by


async def read_join_card(t: Db, booking_id: str, viewer: Viewer) -> JoinCard:
    booking = await get_booking(t, booking_id)
    if booking is None:
        raise fail.not_found("Booking")
    session = await require_session(t, booking["sessionId"])
    extra = await request_extra(t, booking_id)
    counts = await klass_counts(t, session)
    player = await get_player(t, booking["playerId"]) if booking["playerId"] else None
    position = await wait_position(t, session["id"], booking_id) if booking["status"] == "waitlisted" else None
    waiting = await wait_count(t, session["id"])
    end = extra["requestEndReason"]
    state, end_reason, superseded_by = await _join_request_state(t, booking, session, end)
    photo = await player_photo(t, booking["playerId"])
    payer = await maybe_one(t, repo.USER_NAME, [booking["bookedByUserId"]]) if viewer == "coach" else None
    asked = (
        await maybe_one(t, repo.ASKED_BY_PHOTO, [booking["providerId"], booking["playerId"], booking["bookedByUserId"]])
        if viewer == "coach" and booking["playerId"]
        else None
    )
    parts: JoinParts = {
        "counts": counts,
        "player": player,
        "photoUrl": photo,
        "payerName": payer["name"] if payer else None,
        "askerName": payer["name"] if payer else None,
        "askerPhoto": (asked or {}).get("photoUrl"),
        "position": position,
        "waiting": waiting,
        "state": state,
        "endReason": end_reason,
        "supersededBy": superseded_by,
    }
    return assemble_join_card(booking, session, extra, viewer, parts)


async def read_wait_place(t: Db, booking_id: str, viewer: Viewer) -> WaitPlace:
    booking = await get_booking(t, booking_id)
    if booking is None:
        raise fail.not_found("Booking")
    session = await require_session(t, booking["sessionId"])
    extra = await request_extra(t, booking_id)
    end = extra["requestEndReason"]
    waiting = await wait_count(t, session["id"])
    state: str
    end_reason: str | None = None
    position: int | None = None
    if booking["status"] == "waitlisted":
        if session["status"] != "scheduled":
            state, end_reason = "ended", "cancelled"
        elif session["started"]:
            state, end_reason = "ended", "started"
        else:
            state = "waiting"
            position = await wait_position(t, session["id"], booking_id)
    elif booking["status"] == "offered":
        if session["status"] != "scheduled":
            state, end_reason = "ended", "cancelled"
        elif session["started"] or (booking["offerExpiresAt"] is not None and clock.ms(as_dt(booking["offerExpiresAt"])) <= clock.ms(clock.business_now())):
            state, end_reason = "ended", "started" if session["started"] else "expired"
        else:
            state = "offered"
    elif booking["status"] == "expired" and not _no_wait_trace(booking, end):
        state, end_reason = "ended", "started" if session["started"] else "expired"
    elif booking["status"] == "withdrawn":
        state, end_reason = "ended", "removed" if end == "removed" else ("taken_back" if end == "taken_back" else "left")
    elif booking["status"] == "declined":
        state, end_reason = "ended", "declined"
    elif booking["status"] == "superseded":
        state, end_reason = "ended", "asked_again"
    else:
        raise fail.not_found("Waitlist place")
    if viewer == "family":
        allowed: list[str] = []
        if state == "waiting":
            allowed = ["leave"]
        elif state == "offered":
            allowed = ["take", "give_up"]
    else:
        allowed = []
    pay_options = (
        pay_options_for(price_cents=booking["priceCents"], methods=session["methods"], card_timing=session["cardTiming"], takes_cards=session["takesCards"])
        if state == "offered"
        else None
    )
    prepaid_left = await prepaid_svc.prepaid_balance(t, booking["bookedByUserId"], session) if viewer == "family" and state == "offered" else 0
    rule = terms.cancel_rule_for(session, booking["priceCents"])
    superseded_by = None
    if booking["status"] == "superseded":
        hit = await maybe_one(t, repo.SUPERSEDED_BY, [booking["id"]])
        superseded_by = hit["id"] if hit else None
    return {
        "bookingId": booking["id"],
        "version": mint_place_version(booking["id"], booking["status"], position, booking["offerExpiresAt"], booking["priceCents"]),
        "sessionId": session["id"],
        "title": session["title"],
        "startsAt": session["startsAt"],
        "endsAt": session["endsAt"],
        "place": session["locationName"],
        "player": {"playerId": booking["playerId"], "name": booking["playerName"], "photoUrl": await player_photo(t, booking["playerId"])},
        "state": state,  # type: ignore[typeddict-item]
        "endReason": end_reason,  # type: ignore[typeddict-item]
        "supersededBy": superseded_by,
        "position": position,
        "waitingCount": waiting,
        "offerExpiresAt": booking["offerExpiresAt"],
        "priceCents": booking["priceCents"],
        "payOptions": pay_options,
        "allowed": allowed,  # type: ignore[typeddict-item]
        "freeCancelUntil": rule["freeCancelUntil"],
        "lateCancelCents": rule["lateCancelCents"],
        "cancelState": rule["cancelState"],
        "cancelWindowHours": rule["cancelWindowHours"],
        "prepaidLeft": prepaid_left,
    }


async def _charged_as_invited(t: Db, session: SessionView, player_id: str) -> SessionView:
    if session["cardTiming"] != "at_booking" or not await is_weekly(t, session["offeringId"]):
        return session
    if not await t.query(repo.INVITES_MANY, [[session["id"]], [player_id]]):
        return session
    return {**session, "cardTiming": "day_before"}


async def read_join_quote(t: Db, session_id: str, player_id: str) -> JoinQuote:
    session = await require_session(t, session_id)
    player = await get_player(t, player_id)
    if player is None:
        raise fail.not_found("Player")
    counts = await klass_counts(t, session)
    kept = await maybe_one(t, repo.KEPT_TERMS, [session_id, player_id])
    price = kept["price"] if kept else session["priceCents"]
    if kept:
        frozen = rule_from(cast("Booking", {"ruleCancelWindowHours": kept["window"], "ruleLateCancelFeePct": kept["pct"]}), session)
        session = cast("SessionView", {**session, "cancelWindowHours": frozen["cancelWindowHours"], "lateCancelFeePct": frozen["lateCancelFeePct"]})
    rule = terms.cancel_rule_for(session, price)
    return {
        "version": mint_quote_version(session_id, session),
        "sessionId": session["id"],
        "startsAt": session["startsAt"],
        "endsAt": session["endsAt"],
        "place": session["locationName"],
        "priceCents": price,
        "spotsLeft": counts["spotsLeft"],
        "capacity": session["capacity"],
        "levelNote": quote_level_note(session, player),
        "owesIfAcceptedCents": price,
        "freeCancelUntil": rule["freeCancelUntil"],
        "lateCancelCents": rule["lateCancelCents"],
        "cancelState": rule["cancelState"],
        "cancelWindowHours": rule["cancelWindowHours"],
        "terms": session_terms({**await _charged_as_invited(t, session, player_id), "priceCents": price}),
    }


def line_state(status: BookingStatus) -> Literal["booked", "waiting", "offered", "invited"] | None:
    if status in ("confirmed", "attended", "no_show"):
        return "booked"
    if status == "waitlisted":
        return "waiting"
    if status in ("offered", "invited"):
        return status
    return None


def paid_state(status: BookingStatus, payment_status: str, owed: bool, reported: bool) -> Literal["paid", "reported", "not_paid"] | None:
    if reported:
        return "reported"
    if payment_status in ("paid", "paid_external", "credit"):
        return "paid"
    if owed:
        return "not_paid"
    if status in ("confirmed", "attended", "no_show") and payment_status == "due":
        return "not_paid"
    return None


async def roster_waits(t: Db, session_id: str, session: SessionView | None, rows: list[RosterRow]) -> tuple[dict[str, dict[str, Any]], str]:
    found = {row["id"]: dict(row) for row in await t.query(repo.ROSTER_WAIT, [session_id])}
    taken = (await t.query(repo.SEAT_COUNT, [session_id, clock.business_now()]))[0]["n"] if session is not None else 0
    version = mint_roster_version(session_id, taken, session["capacity"] if session is not None else 0)
    preview = {"wouldMake": taken + 1, "priceCents": session["priceCents"]} if session is not None else None
    waits: dict[str, dict[str, Any]] = {}
    for r in rows:
        wait = dict(found.get(r["bookingId"], {}))
        if r["status"] == "waitlisted":
            wait["admitPreview"] = preview
        waits[r["bookingId"]] = wait
    return waits, version
