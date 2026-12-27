from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.move_cards import build_card, is_expired
from app.domains.events.repo import day_move as day_repo
from app.shared.names import first_name

if TYPE_CHECKING:
    from app.domains.bookings.types import MoveCard, MoveChangeRow
    from app.domains.calendar.types import PendingMove


async def _whose_turn(db: Db, change: MoveChangeRow, card: MoveCard, coach: bool) -> tuple[bool, str | None]:
    if change["askedBy"] != "player":
        waiting = _waiting_for(card)
        return waiting is not None and not coach, waiting
    if (card["coachAnswer"] or "pending") != "pending":
        return False, None
    [row] = await db.query(repo.COACH_NAME, [change["id"]])
    return coach, first_name(row["name"])


def _waiting_for(card: MoveCard) -> str | None:
    names = [first_name(p["name"]) for p in card["players"] if p["answer"] in ("pending", "told")]
    if not names:
        return None
    if len(names) > 3:
        return f"{', '.join(names[:3])} +{len(names) - 3} more"
    return ", ".join(names)


async def _any_player_booked(db: Db, change_id: str) -> bool:
    dates = await db.query(repo.DATES_OF, [change_id])
    answers = await db.query(repo.ANSWERS_OF, [change_id])
    for date in dates:
        if date["sessionId"] is None:
            continue
        for answer in answers:
            latest = await maybe_one(db, repo.BOOKING_ON_SESSION, [date["sessionId"], answer["playerId"]])
            if latest is not None and latest["status"] in OPEN_STATUSES:
                return True
    return False


async def move_request_for(db: Db, session_id: str, viewer: dict[str, Any], booking: Mapping[str, Any] | None = None) -> MoveCard | None:
    change = await maybe_one(db, repo.NEWEST_CHANGE_FOR_SESSION, [session_id, clock.business_now()])
    if change is None:
        return None
    gone = change["state"] != "open" and not (change["endReason"] == "declined" and change["ifDeclined"] == "cancel")
    if gone and not await _any_player_booked(db, change["id"]):
        return None
    if change["state"] != "open" and change["endedAt"] is not None and await _outlived(db, session_id, change["endedAt"], booking):
        return None
    card = await build_card(db, change, viewer)
    return card if card["players"] or viewer["kind"] == "coach" else None


async def open_day_request(db: Db, day_id: str, viewer: dict[str, Any]) -> MoveCard | None:
    change = await maybe_one(db, day_repo.NEWEST_OPEN_FOR_DAY, [day_id])
    if change is None or is_expired(change, clock.business_now()):
        return None
    card = await build_card(db, change, viewer)
    asker = await maybe_one(db, repo.PROVIDER_OF_USER, [viewer["userId"]])
    return card if asker is not None and asker["id"] == change["providerId"] else {**card, "allowed": []}


async def _outlived(db: Db, session_id: str, ended_at: Any, booking: Mapping[str, Any] | None) -> bool:
    if booking is not None:
        return clock.ms(booking["createdAt"]) > clock.ms(ended_at)
    return await maybe_one(db, repo.BOOKING_AFTER, [session_id, list(OPEN_STATUSES), ended_at]) is not None


async def pending_for_days(db: Db, day_ids: list[str], user_id: str, *, coach: bool) -> dict[str, PendingMove]:
    if not day_ids:
        return {}
    viewer = {"kind": "coach" if coach else "family", "userId": user_id}
    now = clock.business_now()
    seen: dict[str, PendingMove] = {}
    for change in await db.query(repo.OPEN_CHANGES_FOR_DAYS, [day_ids]):
        did = change["dateDayId"]
        if did in seen or is_expired(change, now):
            continue
        card = await build_card(db, change, viewer)
        date = next((d for d in await db.query(repo.DATES_OF, [change["id"]]) if d["dayId"] == did), None)
        if date is None:
            continue
        your_turn, waiting = await _whose_turn(db, change, card, coach)
        seen[did] = {
            "changeId": change["id"],
            "version": card["version"],
            "yourTurn": your_turn,
            "which": "current",
            "changes": date["changes"],
            "newStartsAt": date["newStartsAt"],
            "newEndsAt": date["newEndsAt"],
            "newPlace": date["newPlace"],
            "answerBy": card["answerBy"],
            "waitingFor": waiting,
            "counts": card["counts"],
        }
    return seen


async def open_change_for_booking(db: Db, session_id: str) -> MoveChangeRow | None:
    change = await maybe_one(db, repo.NEWEST_OPEN_FOR_SESSION, [session_id])
    if change is not None and is_expired(change, clock.business_now()):
        return None
    return change


async def pending_for_sessions(db: Db, session_ids: list[str], user_id: str, *, coach: bool) -> dict[str, PendingMove]:
    if not session_ids:
        return {}
    viewer = {"kind": "coach" if coach else "family", "userId": user_id}
    now = clock.business_now()
    seen: dict[str, PendingMove] = {}
    for change in await db.query(repo.OPEN_CHANGES_FOR_SESSIONS, [session_ids]):
        sid = change["dateSessionId"]
        if sid in seen or is_expired(change, now):
            continue
        card = await build_card(db, change, viewer)
        date = next((d for d in card["dates"] if d["sessionId"] == sid), None)
        if date is None:
            continue
        your_turn, waiting = await _whose_turn(db, change, card, coach)
        seen[sid] = {
            "changeId": change["id"],
            "version": card["version"],
            "yourTurn": your_turn,
            "which": "current",
            "changes": date["changes"],
            "newStartsAt": date["new"]["startsAt"],
            "newEndsAt": date["new"]["endsAt"],
            "newPlace": date["new"]["place"],
            "answerBy": card["answerBy"],
            "waitingFor": waiting,
            "counts": card["counts"],
        }
    return seen
