from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import text
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.domains.accounts.service.players import require_managed_player
from app.domains.bookings.repo import cancelling as cancelling_repo
from app.domains.bookings.repo import commands as commands_repo
from app.domains.bookings.service import records
from app.domains.bookings.service.access import with_effects
from app.domains.bookings.service.cancel_quote import build_cancel_quote, with_series
from app.domains.bookings.service.cancel_series import cancel_family_series
from app.domains.bookings.service.cancelling import announce_family_cancel, cancel_booking
from app.domains.bookings.service.invite_texts import series_booking_ids, series_cancel_texts
from app.domains.bookings.service.queries import booking_access
from app.domains.bookings.service.records import add_effects, get_booking, lock_booking, no_effects
from app.domains.schedule.service.sessions import require_session
from app.shared import format
from app.shared.fees import processing_fee_cents
from app.shared.wording import CANCEL_RULE_COPY, REMOVE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.schemas import Cancellation
    from app.domains.bookings.types import Booking, BookingAccess, Cancelled, CancelOutcome, CancelQuote
    from app.domains.schedule.types import SessionView


async def cancel(db: Db, actor: Actor, booking_id: str, wish: Cancellation, link: str | None) -> Cancelled:
    target = await records.require_booking(db, booking_id)
    access = await booking_access(db, actor, target, link)
    sent = wish.given()
    if "playerIds" in sent or "version" in sent:
        return await _cancel_chosen(db, actor, target, access, wish)
    return await _cancel_single(db, actor, target, access, wish, booking_id)


async def _cancel_single(db: Db, actor: Actor, target: Booking, access: BookingAccess, wish: Cancellation, booking_id: str) -> Cancelled:
    if wish.all_in_series and access != "provider":
        ids = await series_booking_ids(db, target)
        all_ids = ids if booking_id in ids else [booking_id, *ids]
        return await with_effects(db, lambda t: _cancel_series_result(t, all_ids, booking_id, wish.reason_key, wish.note, actor["userId"]))
    payer_rows = await maybe_one(db, commands_repo.PAYER_NAME, [target.get("bookedByUserId")])
    payer = (payer_rows or {}).get("name") or target.get("playerName", "")

    async def run(t: Db) -> CancelOutcome:
        outcome = await cancel_booking(
            t,
            booking_id,
            by_provider=access == "provider",
            waive_fee=access == "provider" and wish.waive_fee,
            reason_key=wish.reason_key,
            note=wish.note,
            cancelled_by=actor["userId"],
        )
        if access != "provider":
            await announce_family_cancel(t, [booking_id], wish.reason_key, wish.note)
        booking = outcome["booking"]
        terms = outcome["terms"]
        if access == "provider" and target.get("status") == "invited":
            from app.domains.todo.service.invite_endings import write_invite_ended

            await write_invite_ended(t, "cancel", booking_id=booking_id)
            return {"result": {"booking": booking, "summary": terms.get("summary"), "message": "Invite cancelled."}, "effects": outcome.get("effects")}
        back = terms.get("outsideBackCents", 0) + terms.get("claimBackCents", 0)
        how = "in cash" if booking.get("payMethod") == "cash" else "by Zelle" if booking.get("payMethod") == "zelle" else "by Venmo"
        if access != "provider":
            message = CANCEL_RULE_COPY["nothingCharged"] if terms.get("summary", "").endswith(CANCEL_RULE_COPY["nothingDue"]) else terms.get("summary")
        elif back > 0:
            message = text.fill(
                REMOVE_COPY["sendBack"],
                name=booking.get("playerName", ""),
                payer=(text.split_words(text.trim(payer)) or [payer])[0],
                amount=format.format_money(back),
                how=how,
            )
        elif terms["refundCents"] > 0:
            fee_share = booking.get("feeShareCents")
            message = text.fill(
                REMOVE_COPY["cardBack"],
                name=booking.get("playerName", ""),
                amount=format.format_money(terms["refundCents"] + (fee_share if fee_share is not None else processing_fee_cents(booking.get("priceCents", 0)))),
            )
        else:
            message = text.fill(REMOVE_COPY["told"], name=booking.get("playerName", ""), payer=payer)
        return {"result": {"booking": booking, "summary": terms["summary"], "message": message}, "effects": outcome["effects"]}

    return await with_effects(db, run)


async def _cancel_series_result(
    t: Db, all_ids: list[str], primary_id: str, reason_key: str | None = None, note: str | None = None, cancelled_by: str | None = None
) -> CancelOutcome:
    done = await cancel_family_series(t, all_ids, primary_id, reason_key, note, cancelled_by)
    return {"result": {"booking": done["booking"], "summary": done["summary"], "message": done["summary"]}, "effects": done["effects"]}


async def _cancel_chosen(db: Db, actor: Actor, target: Booking, access: BookingAccess, wish: Cancellation) -> Cancelled:
    if not wish.reason_key:
        raise AppError(
            "invalid_input",
            "Choose a reason first.",
            {"reason": "reason_required", "field": "reasonKey", "fields": [{"path": "reasonKey", "message": "Choose a reason first."}]},
        )
    player_ids = list(dict.fromkeys(wish.player_ids or [target["playerId"] or ""]))
    if access != "provider":
        for pid in player_ids:
            await require_managed_player(db, actor, pid)

    async def run(t: Db) -> CancelOutcome:
        locked = [await lock_booking(t, (await _open_family_booking(t, target, actor, access, pid))["id"]) for pid in player_ids]
        session = locked[0]["session"]
        every_date = await _lock_series(t, [entry["booking"] for entry in locked]) if wish.all_in_series and access != "provider" else []
        if wish.version is not None:
            fresh = await _fresh_quote(t, session, actor, access, target)
            await _refuse_if_changed(t, wish.version, fresh, locked[0]["booking"], session, bool(every_date))
        if every_date:
            done = await cancel_family_series(t, every_date, locked[0]["booking"]["id"], wish.reason_key, wish.note, actor["userId"])
            return {"result": {"booking": done["booking"], "summary": done["summary"], "message": done["summary"]}, "effects": done["effects"]}
        effects = no_effects()
        names: list[str] = []
        first_id = locked[0]["booking"]["id"]
        for entry in locked:
            outcome = await cancel_booking(
                t,
                entry["booking"]["id"],
                by_provider=access == "provider",
                waive_fee=access == "provider" and wish.waive_fee,
                reason_key=wish.reason_key,
                note=wish.note,
                cancelled_by=actor["userId"],
            )
            add_effects(effects, outcome["effects"])
            names.append(outcome["booking"]["playerName"])
        booking = await get_booking(t, first_id)
        assert booking is not None
        if access != "provider":
            await announce_family_cancel(t, [entry["booking"]["id"] for entry in locked], wish.reason_key, wish.note)
        left = await t.query(cancelling_repo.FAMILY_SESSION_BOOKINGS, [target["sessionId"], target["bookedByUserId"]])
        left_names = [b["playerName"] for b in left]
        summary = f"{' and '.join(names)} cancelled."
        if left_names:
            summary += f" {' and '.join(left_names)} is still booked."
        return {"result": {"booking": booking, "summary": summary, "message": summary}, "effects": effects}

    return await with_effects(db, run)


async def _lock_series(t: Db, bookings: list[Booking]) -> list[str]:
    every_date: list[str] = []
    for booking in bookings:
        ids = await series_booking_ids(t, booking)
        every_date.extend(ids if booking["id"] in ids else [booking["id"], *ids])
    every_date = list(dict.fromkeys(every_date))
    for booking_id in every_date:
        await lock_booking(t, booking_id)
    return every_date


async def _refuse_if_changed(t: Db, version: str, fresh: CancelQuote, booking: Booking, session: SessionView, series: bool) -> None:
    if not series and version.split(".")[0] == fresh["version"]:
        return
    now = with_series(fresh, (await series_cancel_texts(t, booking, session))["cancelAll"])
    if not series or version != now["version"]:
        raise fail.conflict("The request changed. Check it again.", {"reason": "version_changed", "cancelQuote": now})


async def _open_family_booking(t: Db, target: Booking, actor: Actor, access: BookingAccess, player_id: str) -> Booking:
    booker = target["bookedByUserId"] if access == "provider" else actor["userId"]
    rows = await t.query(cancelling_repo.FAMILY_SESSION_BOOKINGS, [target["sessionId"], booker])
    for row in rows:
        if row["playerId"] == player_id:
            return row
    history = await t.query(records.repo.PLAYER_SESSION_BOOKINGS, [target["sessionId"], player_id])
    if history:
        session = await require_session(t, target["sessionId"])
        fresh = await _fresh_quote(t, session, actor, access, target)
        raise fail.conflict("This booking is already closed.", {"reason": "booking_cancelled", "cancelQuote": fresh})
    raise fail.not_found("Booking")


async def _fresh_quote(t: Db, session, actor: Actor, access: BookingAccess, target: Booking) -> CancelQuote:
    booker = target["bookedByUserId"] if access == "provider" else actor["userId"]
    family = await t.query(cancelling_repo.FAMILY_SESSION_BOOKINGS, [target["sessionId"], booker])
    return await build_cancel_quote(t, session, family, actor.get("playerId"))
