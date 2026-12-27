from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, cast

from app.core import clock, text
from app.core.db import Db
from app.core.errors import fail
from app.domains.bookings.repo import cancelling as cancelling_repo
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.repo import moves as moves_repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.allocation_holds import refresh_offer_deadlines
from app.domains.bookings.service.cancelling import cancel_for_move
from app.domains.bookings.service.move_cards import reason_label, store_back_for_date
from app.domains.bookings.service.move_money import back_for_booking, move_charge_for
from app.domains.bookings.service.move_preview import _place
from app.domains.bookings.service.moves import move_ask_text, record_moved_from
from app.domains.bookings.service.records import add_effects, as_dt, lock_session, no_effects, notify_booker, whose_booking
from app.domains.schedule.schemas import UpdateSession
from app.domains.schedule.service.overlap import check_overlaps
from app.domains.schedule.service.session_edit import update_session
from app.shared.time import zoned_parts
from app.shared.wording import MOVE_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import CancelledBooking, MoveAnswerRow, MoveChangeRow, MoveDateRef, MoveDateRow, PreviewDate
    from app.domains.schedule.schemas import CoachMoveWish
    from app.domains.schedule.types import SessionView
    from app.domains.settlement.types import Effects


def _commit_wish(date: MoveDateRow, session: SessionView) -> UpdateSession:
    assert date["newStartsAt"] is not None and date["newEndsAt"] is not None
    local = zoned_parts(as_dt(date["newStartsAt"]), session["timezone"])
    minutes = (clock.ms(as_dt(date["newEndsAt"])) - clock.ms(as_dt(date["newStartsAt"]))) // 60_000
    base = {"date": str(local["date"]), "start_time": str(local["time"])[:5], "duration_minutes": minutes}
    if date["newCourtId"] != date["oldCourtId"] and date["newCourtId"] is not None:
        return UpdateSession(**base, court_id=date["newCourtId"], location_name=None)
    if date["newPlace"] != date["oldPlace"]:
        return UpdateSession(**base, location_name=date["newPlace"])
    return UpdateSession(**base)


async def take_off_for_move(t: Db, booking_id: str, change_id: str) -> CancelledBooking:
    result = await cancel_for_move(t, booking_id)
    await t.query(repo.MARK_OFF, [booking_id, change_id])
    await t.query(cancelling_repo.DECLINE_MOVE_MARK, [booking_id, clock.business_now()])
    return result


async def _take_off_decliners(t: Db, change: MoveChangeRow, date: MoveDateRow, answers: dict[str, MoveAnswerRow], effects: Effects) -> None:
    for player_id, answer in answers.items():
        if answer["answer"] != "no":
            continue
        latest = await t.query(repo.BOOKING_ON_SESSION, [date["sessionId"], player_id])
        if not latest or latest[0]["status"] not in OPEN_STATUSES:
            continue
        back = await back_for_booking(t, latest[0])
        result = await take_off_for_move(t, latest[0]["id"], change["id"])
        add_effects(effects, result["effects"])
        await t.query(repo.SET_ANSWER, [change["id"], player_id, "no"])
        await store_back_for_date(t, change["id"], player_id, date["id"], back)


async def tell_invited(t: Db, session: SessionView, from_: datetime | None, reason_key: str | None, note: str | None, court: str | None) -> None:
    open_bookings = await t.query(moves_repo.OPEN_WITH_MOVED_FROM, [session["id"], list(OPEN_STATUSES)])
    reason = reason_label(reason_key)  # type: ignore[arg-type]
    sentence = f" Reason: {reason['label']}." if reason else ""
    if note:
        sentence += f" {note}"
    for booking in open_bookings:
        if booking["status"] != "invited":
            continue
        ask = move_ask_text(
            session["providerName"],
            await whose_booking(t, booking),
            session["title"],
            booking["movedFrom"] if from_ is None else from_,
            as_dt(session["startsAt"]),
            session["timezone"],
            court,
        )
        await notify_booker(t, booking, "session.moved", text.fill(MOVE_COPY["movedTitle"], title=session["title"]), f"{ask}{sentence}")


async def _tell_moved(t: Db, session: SessionView, from_: datetime | None, court: str | None, pending: set[str]) -> None:
    open_bookings = await t.query(moves_repo.OPEN_WITH_MOVED_FROM, [session["id"], list(OPEN_STATUSES)])
    for booking in open_bookings:
        if booking["status"] == "invited":
            continue
        ask = move_ask_text(
            session["providerName"],
            await whose_booking(t, booking),
            session["title"],
            booking["movedFrom"],
            as_dt(session["startsAt"]),
            session["timezone"],
            court,
        )
        body = f"{ask} {MOVE_COPY['tapToAnswer']}" if booking["playerId"] in pending else ask
        await notify_booker(t, booking, "session.moved", text.fill(MOVE_COPY["movedTitle"], title=session["title"]), body)


async def commit_requested_date(t: Db, change: MoveChangeRow, date: MoveDateRow, answers: dict[str, MoveAnswerRow]) -> tuple[MoveDateRef, Effects]:
    effects = no_effects()
    session = await lock_session(t, date["sessionId"] or "")
    assert date["newStartsAt"] is not None and date["newEndsAt"] is not None
    if date["oldStartsAt"] is None or clock.ms(session["startsAt"]) != clock.ms(as_dt(date["oldStartsAt"])):
        raise fail.conflict("The time changed in the meantime. Nothing moved.", {"reason": "time_changed"})
    result = await update_session(t, change["providerId"], session["id"], _commit_wish(date, session), allow_move=True)
    await check_overlaps(t, change["providerId"], [session["id"]], {"allowOverlap": True, "allowBookedOverlap": True})
    fresh = result["session"]
    await refresh_offer_deadlines(t, fresh)
    from_ = as_dt(date["oldStartsAt"]) if date["oldStartsAt"] else None
    if from_ is not None and clock.ms(from_) != clock.ms(as_dt(fresh["startsAt"])):
        await record_moved_from(t, {session["id"]: from_})
    await _take_off_decliners(t, change, date, answers, effects)
    for row in await t.query(repo.SESSION_ROSTER_OPEN, [session["id"], list(OPEN_STATUSES)]):
        await move_charge_for(t, row, fresh, as_dt(date["newStartsAt"]), effects)
    await t.query(repo.TOUCH_MOVED, [session["id"], list(OPEN_STATUSES)])
    if "time" in date["changes"]:
        await t.query(moves_repo.SYNC_MOVE_TIME, [session["id"], list(OPEN_STATUSES)])
    if "place" in date["changes"]:
        await t.query(moves_repo.SYNC_MOVE_COURT, [session["id"], list(OPEN_STATUSES)])
    court = date["newPlace"] if "place" in date["changes"] else None
    yes = [player_id for player_id, answer in answers.items() if answer["answer"] == "yes"]
    if yes:
        await t.query(repo.SET_ANSWERED_FOR, [session["id"], yes])
        await t.query(repo.CLEAR_MOVED_FOR, [session["id"], yes])
    pending = {player_id for player_id, answer in answers.items() if answer["answer"] == "pending"}
    await _tell_moved(t, fresh, from_, court, pending)
    await tell_invited(t, fresh, from_, change["reasonKey"], change["note"], court)
    await t.query(repo.SET_DATE_STATE, [date["id"], "moved"])
    return {"sessionId": session["id"], "startsAt": fresh["startsAt"], "endsAt": fresh["endsAt"], "place": fresh["locationName"]}, effects


async def courts_for(db: Db, provider_id: str, sessions: list[SessionView], wish: CoachMoveWish) -> dict[str, tuple[str | None, str | None]]:
    courts: dict[str, tuple[str | None, str | None]] = {}
    for session in sessions:
        old_court, new_court, _, _ = await _place(db, provider_id, session, wish)
        courts[session["id"]] = (old_court, new_court)
    return courts


async def direct_date(
    t: Db,
    provider_id: str,
    session: SessionView,
    entry: PreviewDate,
    courts: dict[str, tuple[str | None, str | None]],
    allow_overlap: bool,
    reason_key: str | None,
    note: str | None,
) -> MoveDateRef:
    old_court, new_court = courts.get(session["id"], (None, None))
    date = cast(
        "MoveDateRow",
        {
            "oldStartsAt": as_dt(entry["old"]["startsAt"]),
            "newStartsAt": as_dt(entry["new"]["startsAt"]),
            "newEndsAt": as_dt(entry["new"]["endsAt"]),
            "oldCourtId": old_court,
            "newCourtId": new_court if entry["new"]["place"] != entry["old"]["place"] else old_court,
            "oldPlace": entry["old"]["place"],
            "newPlace": entry["new"]["place"],
        },
    )
    result = await update_session(t, provider_id, session["id"], _commit_wish(date, session), allow_move=True)
    await check_overlaps(t, provider_id, [session["id"]], {"allowOverlap": allow_overlap, "allowBookedOverlap": allow_overlap})
    await refresh_offer_deadlines(t, result["session"])
    await tell_invited(t, result["session"], as_dt(session["startsAt"]), reason_key, note, result["session"]["locationName"])
    return {
        "sessionId": session["id"],
        "startsAt": result["session"]["startsAt"],
        "endsAt": result["session"]["endsAt"],
        "place": result["session"]["locationName"],
    }
