from __future__ import annotations

from typing import TYPE_CHECKING, Any, NoReturn

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.access import require_player_side, with_effects
from app.domains.bookings.service.cancelling import cancel_decline_no_charge
from app.domains.bookings.service.move_cards import (
    build_card,
    get_move_cards,
    is_expired,
    parse_version,
    post_move_update,
    store_back_for_date,
    viewer_hashes,
)
from app.domains.bookings.service.move_commit import commit_requested_date
from app.domains.bookings.service.move_expire import expire_now
from app.domains.bookings.service.move_money import back_for_booking
from app.domains.bookings.service.move_preview import ask_set
from app.domains.bookings.service.move_requests import _check_coach_version
from app.domains.bookings.service.move_roster import roster_players
from app.domains.bookings.service.records import add_effects, as_dt, lock_session, no_effects
from app.domains.schedule.service.sessions import require_session

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import MoveAnswerRow, MoveAnswersResult, MoveCard, MoveChangeRow, MoveDateRef, MoveDateRow
    from app.domains.settlement.types import Effects


def _refuse(reason: str, message: str, card: MoveCard) -> NoReturn:
    raise fail.conflict(message, {"reason": reason, "card": card})


async def answer_change_flow(db: Db, actor: Actor, change_id: str, version: str | None, items: list[dict[str, str]], link: str | None) -> MoveAnswersResult:
    change = await maybe_one(db, repo.GET_CHANGE, [change_id])
    if change is None:
        raise fail.not_found("Request")
    if is_expired(change, clock.business_now()):
        ended = await expire_now(db, change_id)
        viewer = {"kind": "family", "userId": actor["userId"]}
        _refuse("request_ended", "This request already ended.", await build_card(db, ended, viewer))
    return await with_effects(db, lambda t: answer_change(t, actor, change_id, version, items, link))


async def _check_version(t: Db, change: MoveChangeRow, user_id: str, version: str | None, card: MoveCard) -> None:
    if version is None:
        return
    seen = parse_version(version)
    if seen is None:
        _refuse("version_changed", "The request changed. Check it again.", card)
    _seq, roster, price = seen
    now_roster, now_price = await viewer_hashes(t, change, {"kind": "family", "userId": user_id})
    if roster != now_roster:
        _refuse("players_changed", "The request changed. Check it again.", card)
    if price != now_price:
        _refuse("price_changed", "The price changed in the meantime. Nothing was sent.", card)
    if _seq != change["seq"]:
        _refuse("version_changed", "The request changed. Check it again.", card)


async def _check_time(t: Db, dates: list[MoveDateRow], card: MoveCard) -> None:
    left = 0
    for date in dates:
        if date["state"] != "open":
            continue
        if date["sessionId"] is None or date["oldStartsAt"] is None:
            left += 1
            continue
        session = await require_session(t, date["sessionId"])
        if clock.ms(session["startsAt"]) != clock.ms(as_dt(date["oldStartsAt"])):
            _refuse("time_changed", "The time changed in the meantime. Nothing was sent.", card)
        if clock.ms(session["startsAt"]) <= clock.ms(clock.business_now()):
            await t.query(repo.SET_DATE_STATE, [date["id"], "stayed"])
        else:
            left += 1
    if not left:
        _refuse("session_started", "This session has started, so it can’t be moved.", card)


async def _check_answers(
    t: Db, actor: Actor, change: MoveChangeRow, dates: list[MoveDateRow], items: list[dict[str, str]], link: str | None, card: MoveCard
) -> list[dict[str, Any]]:
    everyone = await roster_players(t, dates)
    by_player = {p["playerId"]: p for p in everyone}
    answers = {a["playerId"]: a for a in await t.query(repo.ANSWERS_OF, [change["id"]])}
    if len({item["playerId"] for item in items}) != len(items):
        raise fail.bad_request("Answer once per player.")
    checked = []
    for item in items:
        player = by_player.get(item["playerId"])
        if player is None:
            _refuse("players_changed", "The request changed. Check it again.", card)
        if player.get("dayIds"):
            from app.domains.events.repo import day_move as day_repo

            if player["bookedByUserId"] != actor["userId"]:
                raise fail.not_found("Request")
            latest = await maybe_one(t, day_repo.REG_ON_DAY, [player["eventId"], player["dayIds"][0], player["playerId"]])
            if latest is None:
                _refuse("booking_cancelled", "This booking was cancelled.", card)
        else:
            await require_player_side(t, actor, player["id"], link, "answer")
            latest = await maybe_one(t, repo.BOOKING_ON_SESSION, [player["sessionIds"][0], player["playerId"]])
            if latest is None or latest["status"] not in OPEN_STATUSES:
                _refuse("booking_cancelled", "This booking was cancelled.", card)
        if player["playerId"] in answers and answers[player["playerId"]]["answer"] != "pending":
            _refuse("already_answered", "You already answered for this player.", card)
        checked.append({"playerId": player["playerId"], "familyUserId": player["bookedByUserId"], "choice": item["choice"]})
    return checked


async def _save_answers(t: Db, change_id: str, checked: list[dict[str, Any]]) -> None:
    for item in checked:
        await t.query(repo.UPSERT_ANSWER, [change_id, item["playerId"], item["familyUserId"]])
        await t.query(repo.SET_ANSWER, [change_id, item["playerId"], item["choice"]])


async def _decline_cancel(t: Db, change: MoveChangeRow, date: MoveDateRow, player_id: str, effects: Effects) -> None:
    latest = await maybe_one(t, repo.BOOKING_ON_SESSION, [date["sessionId"], player_id])
    assert latest is not None
    back = await back_for_booking(t, latest)
    result = await cancel_decline_no_charge(t, latest["id"])
    add_effects(effects, result["effects"])
    await t.query(repo.SET_ANSWER, [change["id"], player_id, "no"])
    await store_back_for_date(t, change["id"], player_id, date["id"], back)
    await t.query(repo.SET_DATE_STATE, [date["id"], "cancelled"])


async def _decide_date(t: Db, change: MoveChangeRow, date: MoveDateRow, answers: dict[str, MoveAnswerRow], effects: Effects, moved: list[MoveDateRef]) -> None:
    players = await roster_players(t, [date])
    asked = ask_set(players)
    states = [answers[p["playerId"]]["answer"] if p["playerId"] in answers else "pending" for p in asked]
    if any(s == "pending" for s in states):
        return
    if change["kind"] == "one_on_one":
        if "yes" in states:
            try:
                ref, found = await commit_requested_date(t, change, date, answers)
            except AppError as blocked:
                if blocked.code != "conflict" or (blocked.reason or "") not in ("overlap_booked", "overlap_empty", "overlap_event", "series_time_taken"):
                    raise
                await _end_blocked(t, change)
                return
            add_effects(effects, found)
            moved.append(ref)
        elif change["ifDeclined"] == "cancel":
            await _decline_cancel(t, change, date, asked[0]["playerId"], effects)
        else:
            await t.query(repo.SET_DATE_STATE, [date["id"], "stayed"])
        return
    if "yes" in states:
        try:
            if date["dayId"] is not None:
                from app.domains.events.service.day_move import commit_requested_day

                ref, found = await commit_requested_day(t, change, date, answers)
                add_effects(effects, found)
            else:
                ref, found = await commit_requested_date(t, change, date, answers)
                add_effects(effects, found)
        except AppError as blocked:
            if blocked.code != "conflict" or (blocked.reason or "") not in (
                "overlap_booked",
                "overlap_empty",
                "overlap_event",
                "series_time_taken",
                "same_camp_overlap",
                "day_ask_open",
            ):
                raise
            await _end_blocked(t, change)
            return
        moved.append(ref)
    else:
        await t.query(repo.SET_DATE_STATE, [date["id"], "stayed"])


async def _end_blocked(t: Db, change: MoveChangeRow) -> None:
    await t.query(repo.END_CHANGE, [change["id"], "ended", "blocked", None])
    for date in await t.query(repo.DATES_OF, [change["id"]]):
        if date["state"] == "open":
            await t.query(repo.SET_DATE_STATE, [date["id"], "stayed"])


async def answer_change(t: Db, actor: Actor, change_id: str, version: str | None, items: list[dict[str, str]], link: str | None) -> dict[str, Any]:
    rows = await t.query(repo.LOCK_CHANGE, [change_id])
    if not rows:
        raise fail.not_found("Request")
    change = rows[0]
    viewer = {"kind": "family", "userId": actor["userId"]}
    now = clock.business_now()
    if is_expired(change, now):
        _refuse("request_ended", "This request already ended.", await build_card(t, change, viewer))
    if change["state"] != "open":
        _refuse("request_ended", "This request already ended.", await build_card(t, change, viewer))
    if change["askedBy"] == "player":
        raise fail.forbidden("You asked for this. Your coach answers it.", {"reason": "own_request"})
    dates = await t.query(repo.DATES_OF, [change["id"]])
    card = await build_card(t, change, viewer)
    if link is None and not card["players"]:
        raise fail.not_found("Request")
    await _check_time(t, dates, card)
    await _check_version(t, change, actor["userId"], version, card)
    checked = await _check_answers(t, actor, change, dates, items, link, card)
    await _save_answers(t, change["id"], checked)
    moved, effects = await decide_open_dates(t, change, actor["userId"])
    await post_move_update(t, change["id"])
    [fresh] = await t.query(repo.GET_CHANGE, [change["id"]])
    result: MoveAnswersResult = {"card": await build_card(t, fresh, viewer), "movedDates": moved}
    return {"result": result, "effects": effects}


async def decide_open_dates(t: Db, change: MoveChangeRow, ended_by: str | None = None) -> tuple[list[MoveDateRef], Effects]:
    answers = {a["playerId"]: a for a in await t.query(repo.ANSWERS_OF, [change["id"]])}
    effects = no_effects()
    moved: list[MoveDateRef] = []
    for date in await t.query(repo.DATES_OF, [change["id"]]):
        if date["state"] == "open":
            await _decide_date(t, change, date, answers, effects, moved)
    left = [d for d in await t.query(repo.DATES_OF, [change["id"]]) if d["state"] == "open"]
    if moved:
        await t.query(repo.APPLY_CHANGE, [change["id"], "applied", "answers"])
    elif not left:
        await t.query(repo.END_CHANGE, [change["id"], "ended", "declined", ended_by])
    return moved, effects


BLOCKED_REASONS = ("overlap_booked", "overlap_empty", "overlap_event", "series_time_taken", "time_changed")


async def _coach_card(t: Db, change: MoveChangeRow, user_id: str) -> MoveCard:
    return await build_card(t, change, {"kind": "coach", "userId": user_id})


async def _consume_target(t: Db, change: MoveChangeRow, date: MoveDateRow) -> bool:
    assert date["newStartsAt"] is not None and date["newEndsAt"] is not None
    session = await require_session(t, date["sessionId"] or "")
    others = await t.query(repo.SESSIONS_OVERLAP, [session["offeringId"], [session["id"]], date["newStartsAt"], date["newEndsAt"]])
    if not others:
        return True
    if len(others) > 1:
        return False
    await lock_session(t, others[0]["id"])
    if await t.query(repo.SESSION_ROSTER_OPEN, [others[0]["id"], list(OPEN_STATUSES)]):
        return False
    await t.query(repo.CANCEL_SESSION_QUIET, [others[0]["id"]])
    return True


async def answer_coach(t: Db, provider_id: str, user_id: str, change_id: str, version: str | None, choice: str) -> dict[str, Any]:
    rows = await t.query(repo.LOCK_CHANGE, [change_id])
    if not rows or rows[0]["providerId"] != provider_id:
        raise fail.not_found("Request")
    change = rows[0]
    if is_expired(change, clock.business_now()):
        _refuse("request_ended", "This request already ended.", await _coach_card(t, change, user_id))
    if change["state"] != "open":
        _refuse("request_ended", "This request already ended.", await _coach_card(t, change, user_id))
    if change["askedBy"] != "player":
        raise fail.bad_request("Only a player’s request needs your answer.", {"reason": "nothing_to_answer"})
    await _check_coach_version(t, change, user_id, version)
    await t.query(repo.SET_COACH_ANSWER, [change_id, choice])
    answers = {a["playerId"]: a for a in await t.query(repo.ANSWERS_OF, [change_id])}
    effects = no_effects()
    moved: list[MoveDateRef] = []
    if choice == "yes":
        for date in await t.query(repo.DATES_OF, [change_id]):
            if date["state"] != "open":
                continue
            if "time" in date["changes"] and not await _consume_target(t, change, date):
                await _end_blocked(t, change)
                break
            try:
                ref, found = await commit_requested_date(t, change, date, answers)
            except AppError as blocked:
                if blocked.code != "conflict" or (blocked.reason or "") not in BLOCKED_REASONS:
                    raise
                await _end_blocked(t, change)
                break
            add_effects(effects, found)
            moved.append(ref)
            asked = list(answers)
            if asked:
                await t.query(repo.SET_ANSWERED_FOR, [date["sessionId"], asked])
        if moved:
            await t.query(repo.APPLY_CHANGE, [change_id, "applied", "answers"])
    else:
        for date in await t.query(repo.DATES_OF, [change_id]):
            if date["state"] != "open":
                continue
            if change["ifDeclined"] == "cancel":
                for player_id in answers:
                    latest = await t.query(repo.BOOKING_ON_SESSION, [date["sessionId"], player_id])
                    if latest and latest[0]["status"] in OPEN_STATUSES:
                        cancelled = await cancel_decline_no_charge(t, latest[0]["id"])
                        add_effects(effects, cancelled["effects"])
            await t.query(repo.SET_DATE_STATE, [date["id"], "cancelled" if change["ifDeclined"] == "cancel" else "stayed"])
        await t.query(repo.END_CHANGE, [change_id, "ended", "declined", user_id])
    await post_move_update(t, change_id)
    [fresh] = await t.query(repo.GET_CHANGE, [change_id])
    result: MoveAnswersResult = {"card": await _coach_card(t, fresh, user_id), "movedDates": moved}
    return {"result": result, "effects": effects}


async def answer_coach_flow(db: Db, provider_id: str, user_id: str, change_id: str, version: str, choice: str) -> MoveAnswersResult:
    change = await maybe_one(db, repo.GET_CHANGE, [change_id])
    if change is None or change["providerId"] != provider_id:
        raise fail.not_found("Request")
    if is_expired(change, clock.business_now()):
        ended = await expire_now(db, change_id)
        _refuse("request_ended", "This request already ended.", await build_card(db, ended, {"kind": "coach", "userId": user_id}))
    return await with_effects(db, lambda t: answer_coach(t, provider_id, user_id, change_id, version, choice))


async def retract_family_flow(db: Db, actor: Actor, change_id: str, version: str) -> MoveCard:
    async with tx() as t:
        rows = await t.query(repo.LOCK_CHANGE, [change_id])
        if not rows:
            raise fail.not_found("Request")
        change = rows[0]
        viewer = {"kind": "family", "userId": actor["userId"]}
        if change["askedBy"] != "player" or change["askedByUserId"] != actor["userId"]:
            raise fail.not_found("Request")
        if change["state"] != "open" or is_expired(change, clock.business_now()):
            _refuse("request_ended", "This request already ended.", await build_card(t, change, viewer))
        card = await build_card(t, change, viewer)
        await _check_version(t, change, actor["userId"], version, card)
        await t.query(repo.END_CHANGE, [change_id, "ended", "kept", actor["userId"]])
        for date in await t.query(repo.DATES_OF, [change_id]):
            if date["state"] == "open":
                await t.query(repo.SET_DATE_STATE, [date["id"], "stayed"])
        await post_move_update(t, change_id)
        from app.domains.todo.service.move_endings import write_move_ended

        await write_move_ended(t, change_id, "kept", actor["userId"], get_move_cards)
        [fresh] = await t.query(repo.GET_CHANGE, [change_id])
        return await build_card(t, fresh, viewer)
