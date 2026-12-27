from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.domains.bookings.repo import cancelling as cancelling_repo
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.access import require_player_side, with_effects
from app.domains.bookings.service.move_cards import build_card, post_move_update, store_back_for_date
from app.domains.bookings.service.move_commit import take_off_for_move
from app.domains.bookings.service.move_decide import _check_version, _refuse
from app.domains.bookings.service.move_money import back_for_booking
from app.domains.bookings.service.move_roster import frozen_players
from app.domains.bookings.service.records import add_effects, no_effects
from app.domains.schedule.service.sessions import require_session

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import MoveCard, MoveChangeRow, MoveDateRow


def _still_on(player_ids: list[str], card: MoveCard) -> None:
    told = [p for p in card["players"] if p["playerId"] in player_ids and p["answer"] == "told"]
    if card["state"] == "applied" and told and not any(p["allowed"] for p in told):
        _refuse("request_ended", "This request already ended.", card)


async def _ok_players(t: Db, actor: Actor, change: MoveChangeRow, player_ids: list[str], link: str | None, card: MoveCard) -> tuple[list, dict]:
    if change["state"] == "open":
        raise fail.bad_request("This request is still waiting for answers.", {"reason": "request_open"})
    if change["state"] != "applied" or change["appliedBy"] != "move_now":
        _refuse("request_ended", "This request already ended.", card)
    dates = await t.query(repo.DATES_OF, [change["id"]])
    everyone = await frozen_players(t, change["id"], dates)
    by_player = {p["playerId"]: p for p in everyone}
    answers = {a["playerId"]: a for a in await t.query(repo.ANSWERS_OF, [change["id"]])}
    if len(set(player_ids)) != len(player_ids):
        raise fail.bad_request("Answer once per player.")
    checked = []
    for player_id in player_ids:
        player = by_player.get(player_id)
        if player is None:
            _refuse("players_changed", "The request changed. Check it again.", card)
        if player.get("dayIds"):
            if player["bookedByUserId"] != actor["userId"]:
                raise fail.not_found("Request")
        else:
            await require_player_side(t, actor, player["id"], link, "answer")
        if player_id not in answers or answers[player_id]["answer"] not in ("told", "seen", "cant"):
            _refuse("already_answered", "You already answered for this player.", card)
        checked.append({"playerId": player_id, "bookingId": player["id"]})
    return checked, answers


async def ok_players(t: Db, actor: Actor, change_id: str, version: str | None, player_ids: list[str], link: str | None) -> MoveCard:
    rows = await t.query(repo.LOCK_CHANGE, [change_id])
    if not rows:
        raise fail.not_found("Request")
    change = rows[0]
    viewer = {"kind": "family", "userId": actor["userId"]}
    card = await build_card(t, change, viewer)
    _still_on(player_ids, card)
    await _check_version(t, change, actor["userId"], version, card)
    items, was = await _ok_players(t, actor, change, player_ids, link, card)
    for item in items:
        await t.query(repo.UPSERT_ANSWER, [change_id, item["playerId"], actor["userId"]])
        await t.query(repo.SET_ANSWER, [change_id, item["playerId"], "seen"])
    await t.query(repo.SET_OK_FOR, [change_id, [item["playerId"] for item in items]])
    if any(was[item["playerId"]]["answer"] != "seen" for item in items):
        await post_move_update(t, change_id)
    [fresh] = await t.query(repo.GET_CHANGE, [change_id])
    return await build_card(t, fresh, viewer)


async def ok_players_flow(db: Db, actor: Actor, change_id: str, version: str, player_ids: list[str], link: str | None) -> MoveCard:
    async with tx() as t:
        return await ok_players(t, actor, change_id, version, player_ids, link)


def _cant_reason(dates: list[MoveDateRow]) -> str:
    return "new_time_doesnt_work" if any("time" in date["changes"] for date in dates) else "new_place_doesnt_work"


async def cant_make_it(
    t: Db, actor: Actor, change_id: str, version: str | None, player_ids: list[str], reason_key: str | None, note: str | None, link: str | None
) -> dict[str, Any]:
    rows = await t.query(repo.LOCK_CHANGE, [change_id])
    if not rows:
        raise fail.not_found("Request")
    change = rows[0]
    viewer = {"kind": "family", "userId": actor["userId"]}
    card = await build_card(t, change, viewer)
    _still_on(player_ids, card)
    await _check_version(t, change, actor["userId"], version, card)
    checked, was = await _ok_players(t, actor, change, player_ids, link, card)
    dates = await t.query(repo.DATES_OF, [change_id])
    effects = no_effects()
    void = _cant_reason(dates) if reason_key is None else reason_key
    came_off = False
    for item in checked:
        peeled = 0
        for date in dates:
            if date["dayId"] is not None:
                from app.domains.events.repo import day_move as day_repo
                from app.domains.events.service.day_move_money import take_off_day_reg

                day = await maybe_one(t, day_repo.DAY_BY_ID, [date["dayId"]])
                if day is None or clock.ms(day["startsAt"]) <= clock.ms(clock.business_now()):
                    continue
                reg = await maybe_one(t, day_repo.REG_ON_DAY, [day["eventId"], date["dayId"], item["playerId"]])
                if reg is None:
                    continue
                add_effects(effects, await take_off_day_reg(t, change_id, note or void, actor["userId"], reg, date["dayId"], date["id"]))
                peeled += 1
                continue
            if date["sessionId"] is None:
                continue
            session = await require_session(t, date["sessionId"])
            if clock.ms(session["startsAt"]) <= clock.ms(clock.business_now()):
                continue
            latest = await maybe_one(t, repo.BOOKING_ON_SESSION, [date["sessionId"], item["playerId"]])
            if latest is None or latest["status"] not in OPEN_STATUSES:
                continue
            back = await back_for_booking(t, latest)
            result = await take_off_for_move(t, latest["id"], change_id)
            await t.query(cancelling_repo.SET_CANCEL_REASON, [latest["id"], void, note])
            add_effects(effects, result["effects"])
            await store_back_for_date(t, change_id, item["playerId"], date["id"], back)
            peeled += 1
        if peeled:
            came_off = True
            await t.query(repo.SET_ANSWER, [change_id, item["playerId"], "cant"])
    if any(was[item["playerId"]]["answer"] != "cant" for item in checked):
        if not came_off:
            _refuse("request_ended", "This request already ended.", card)
        await post_move_update(t, change_id)
    [fresh] = await t.query(repo.GET_CHANGE, [change_id])
    result_card: MoveCard = await build_card(t, fresh, viewer)
    return {"result": result_card, "effects": effects}


async def cant_make_it_flow(
    db: Db, actor: Actor, change_id: str, version: str, player_ids: list[str], reason_key: str | None, note: str | None, link: str | None
) -> MoveCard:
    return await with_effects(db, lambda t: cant_make_it(t, actor, change_id, version, player_ids, reason_key, note, link))
