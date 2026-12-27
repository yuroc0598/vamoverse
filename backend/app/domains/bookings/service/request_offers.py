from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING, Any, Literal

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.text import fill
from app.domains.bookings.repo import requests as repo
from app.domains.bookings.service import request_cards as cards
from app.domains.bookings.service import request_versions as versions
from app.domains.bookings.service import requests as requests_svc
from app.domains.bookings.service.allocation import promote_waitlist
from app.domains.bookings.service.records import as_dt, get_booking, lock_booking, lock_session, notify_booker
from app.domains.bookings.service.settling import close_card_pages
from app.domains.payments.service.core import expire_checkouts
from app.domains.schedule.service.sessions import require_session
from app.shared.names import first_name
from app.shared.time_display import clock_range
from app.shared.wording import OVERLAP_COPY

if TYPE_CHECKING:
    from datetime import datetime

    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import Booking, LimitSave, TakeOfferNext, WaitPlace
    from app.domains.schedule.types import SessionView


async def offer_money_quote(t: Db, payment_id: str):
    from app.domains.payments.service.quotes import MoneyQuoteInputs
    from app.shared.fees import processing_fee_cents

    payment = await maybe_one(t, repo.PAYMENT_BOOKING, [payment_id])
    if payment is None or not payment["bookingId"]:
        return None
    locked = await lock_booking(t, payment["bookingId"])
    session: SessionView = locked["session"]
    booking: Booking = locked["booking"]
    if booking["status"] != "offered":
        return None
    if session["status"] != "scheduled" or session["started"]:
        return None
    if booking["offerExpiresAt"] is None or clock.ms(as_dt(booking["offerExpiresAt"])) <= clock.ms(clock.business_now()):
        return None
    window = session["cancelWindowHours"] if session["cancelWindowHours"] is not None else 0
    free_until = clock.from_ms(clock.ms(as_dt(session["startsAt"])) - window * 3_600_000)
    quote: MoneyQuoteInputs = {
        "totalCents": booking["priceCents"] + processing_fee_cents(booking["priceCents"]),
        "refundCents": 0,
        "terms": f"freeCancelUntil={versions.iso(free_until)};windowHours={window}",
        "deadlineMs": clock.ms(as_dt(booking["offerExpiresAt"])),
    }
    return quote


async def supersede_class_request_on_invite(t: Db, session_id: str, player_id: str | None) -> str | None:
    if not player_id:
        return None
    row = await maybe_one(t, repo.OPEN_CLASS_REQUEST, [session_id, player_id])
    if row is None:
        return None
    await t.query(repo.REQ_SUPERSEDE, [row["id"], "invite_sent"])
    booking = await get_booking(t, row["id"])
    session = await require_session(t, session_id)
    if booking is not None:
        await notify_booker(
            t,
            dict(booking),
            "join.superseded",
            f"An invite for {session['title']}",
            f"{session['providerName']} sent an invite instead. It is a card of its own.",
        )
    return row["id"]


async def check_ask_version(t: Db, session: SessionView, player_id: str, version: str | None, supersedes_request_id: str | None, actor_user_id: str) -> None:
    if version is not None:
        mismatch = join_version_mismatch(session, version)
        if mismatch is not None:
            quote = await cards.read_join_quote(t, session["id"], player_id)
            raise fail.conflict("Nothing was sent. Check what changed, then ask.", {"reason": mismatch, "quote": quote})
    if supersedes_request_id is not None:
        await supersede_request_for_reask(t, supersedes_request_id, actor_user_id)


async def supersede_request_for_reask(t: Db, old_request_id: str, actor_user_id: str) -> None:
    old = await get_booking(t, old_request_id, for_update=True)
    if old is None or old["bookedByUserId"] != actor_user_id:
        raise fail.not_found("Request")
    if old["status"] != "requested":
        details: dict[str, Any] = {"reason": "request_ended"}
        if old["playerId"] is not None:
            details["quote"] = await cards.read_join_quote(t, old["sessionId"], old["playerId"])
        raise fail.conflict("This request is already over.", details)
    await t.query(repo.REQ_SUPERSEDE, [old_request_id, "changed"])


async def link_reask(t: Db, new_booking_id: str, old_request_id: str) -> None:
    new = await get_booking(t, new_booking_id)
    old = await get_booking(t, old_request_id)
    known = new if new is not None else old
    if new is None or old is None or new["sessionId"] != old["sessionId"] or new["playerId"] != old["playerId"]:
        details: dict[str, Any] = {"reason": "request_ended"}
        if known is not None and known["playerId"] is not None:
            details["quote"] = await cards.read_join_quote(t, known["sessionId"], known["playerId"])
        raise fail.conflict("This request is already over.", details)
    await t.query(repo.SET_SUPERSEDES, [new_booking_id, old_request_id])


async def snapshot_request(t: Db, booking_id: str) -> None:
    await t.query(repo.SNAPSHOT_REQUEST, [booking_id])


async def apply_limit_with_waitlist(t: Db, session_id: str, new_capacity: int, version: str | None) -> LimitSave:
    session = await lock_session(t, session_id)
    counts = await cards.klass_counts(t, session)
    seats = counts["booked"]
    parsed = versions.parse(version)
    if parsed is None or parsed.get("sid") != session_id or parsed.get("seats") != seats or parsed.get("capacity") != session["capacity"]:
        raise fail.conflict(
            "Who is on this class changed.",
            {"reason": "version_changed", "capacity": session["capacity"], "booked": seats, "held": counts["offeredHeld"]},
        )
    floor = seats
    if new_capacity < floor:
        raise fail.conflict(
            f"{seats - counts['offeredHeld']} booked and {counts['offeredHeld']} offered or invited, so the limit can’t go below {floor}.",
            {"reason": "limit_too_low", "lowestThatWorks": floor, "booked": seats - counts["offeredHeld"], "held": counts["offeredHeld"]},
        )
    before = {row["id"] for row in await t.query(repo.OFFERED_IDS, [session_id])}
    await t.query(repo.SET_CAPACITY, [session_id, new_capacity])
    fresh = await require_session(t, session_id)
    await promote_waitlist(t, fresh)
    after = await t.query(repo.OFFERED_NAMES, [session_id])
    offered_to = [] if len(after) <= len(before) else [first_name(row["name"]) for row in after[len(before) :]]
    if len(offered_to) == 1:
        message = "Saved. The open spot is offered to the waitlist first."
    elif offered_to:
        message = f"Saved. The {len(offered_to)} open spots are offered to the waitlist first."
    else:
        message = "Saved."
    return {"sessionId": session_id, "capacity": new_capacity, "booked": seats, "offeredCount": len(offered_to), "offeredTo": offered_to, "message": message}


async def expire_offer_if_dead(t: Db, booking_id: str) -> bool:
    booking = await get_booking(t, booking_id, for_update=True)
    if booking is None or booking["status"] != "offered":
        return False
    session = await require_session(t, booking["sessionId"])
    if not session["started"] and booking["offerExpiresAt"] is not None and clock.ms(as_dt(booking["offerExpiresAt"])) > clock.ms(clock.business_now()):
        return False
    return await requests_svc.expire_offer_now(t, booking_id)


async def take_offer_with_checkout(
    db: Db,
    actor: Actor,
    booking_id: str,
    version: str | None,
    method: Literal["card", "venmo", "zelle", "cash"] | None,
    sent: bool | None = None,
    use_credit: bool = False,
) -> TakeOfferNext:
    from app.domains.bookings.service import checkout as checkout_svc

    async with tx() as t:
        await expire_offer_if_dead(t, booking_id)
    async with tx() as t:
        pages = await close_card_pages(t, booking_id) if use_credit else []
        out = await requests_svc.take_offer(t, booking_id, version, method, sent, use_credit)
    await expire_checkouts(pages)
    if out["next"] == "checkout":
        out["checkoutUrl"] = await checkout_svc.booking_checkout_url(db, booking_id)
    return out


async def decline_offer_checked(db: Db, booking_id: str, version: str | None) -> WaitPlace:
    async with tx() as t:
        await expire_offer_if_dead(t, booking_id)
    async with tx() as t:
        return await requests_svc.decline_offer(t, booking_id, version)


async def remove_from_waitlist_checked(db: Db, booking_id: str, version: str | None) -> WaitPlace:
    async with tx() as t:
        await expire_offer_if_dead(t, booking_id)
    async with tx() as t:
        return await requests_svc.remove_from_waitlist(t, booking_id, version)


def join_version_mismatch(session: SessionView, version: str | None) -> str | None:
    if version is None:
        return None
    parsed = versions.parse(version)
    if parsed is None or parsed.get("sid") != session["id"]:
        return "version_changed"
    seen = parsed.get("klass")
    now = versions.klass_vec(session)
    if seen == now:
        return None
    if not isinstance(seen, list) or len(seen) != 4:
        return "version_changed"
    if seen[2] != now[2]:
        return "price_changed"
    if seen[0] != now[0]:
        return "time_changed"
    if seen[1] != now[1]:
        return "place_changed"
    return "terms_changed"


def check_midnight(start: datetime, end: datetime, zone: str) -> None:
    try:
        from zoneinfo import ZoneInfo

        local_start = start.astimezone(ZoneInfo(zone))
        midnight = (local_start + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
        if end.astimezone(ZoneInfo(zone)) > midnight:
            raise AppError("invalid_input", "This would end after midnight. Pick an earlier time.", {"reason": "ends_after_midnight"})
    except Exception as error:
        if isinstance(error, AppError):
            raise


async def validate_pick_time(t: Db, provider_id: str, starts_at: datetime | str, ends_at: datetime | str, allow_overlap: bool) -> None:
    from app.domains.coaches.service.profile import provider_time_zone

    start = as_dt(starts_at)
    end = as_dt(ends_at)
    if clock.ms(start) <= clock.ms(clock.business_now()):
        raise AppError("invalid_input", "Pick a time that hasn’t passed.", {"reason": "time_passed"})
    zone = await provider_time_zone(t, provider_id)
    check_midnight(start, end, zone)
    if not allow_overlap:
        other = await maybe_one(t, repo.PICK_OVERLAP, [provider_id, start, end])
        if other is not None:
            raise fail.conflict(
                fill(
                    OVERLAP_COPY["clashBusy"],
                    title=other["title"],
                    range=clock_range(other["startsAt"], other["endsAt"], zone),
                ),
                {"reason": "clash", "other": {"title": other["title"], "startsAt": versions.iso(other["startsAt"]), "endsAt": versions.iso(other["endsAt"])}},
            )


async def find_line_state(t: Db, session_id: str, player_id: str) -> dict[str, Any]:
    from app.domains.bookings.repo.status import OPEN_STATUSES

    row = await maybe_one(t, repo.FIND_STATE, [session_id, player_id, list(OPEN_STATUSES)])
    if row is None:
        return {"state": "open", "position": None, "heldUntil": None}
    status = row["status"]
    if status in ("confirmed", "attended", "no_show"):
        return {"state": "booked", "position": None, "heldUntil": None}
    if status in ("invited", "offered"):
        live = row["offerExpiresAt"] is not None and clock.ms(as_dt(row["offerExpiresAt"])) > clock.ms(clock.business_now())
        if not live:
            return {"state": "open", "position": None, "heldUntil": None}
        return {"state": status, "position": None, "heldUntil": versions.iso(row["offerExpiresAt"])}
    if status == "waitlisted":
        return {"state": "waiting", "position": await cards.wait_position(t, session_id, row["id"]), "heldUntil": None}
    if status == "requested":
        return {"state": "asked", "position": None, "heldUntil": None}
    if status == "held":
        live = row["holdExpiresAt"] is not None and clock.ms(as_dt(row["holdExpiresAt"])) > clock.ms(clock.business_now())
        return {"state": "held" if live else "open", "position": None, "heldUntil": versions.iso(row["holdExpiresAt"]) if live else None}
    return {"state": "open", "position": None, "heldUntil": None}
