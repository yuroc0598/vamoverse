from __future__ import annotations

from typing import TYPE_CHECKING, Any, NoReturn

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.access import with_effects
from app.domains.bookings.service.links import verify_booking_token
from app.domains.bookings.service.move_cards import build_card, get_move_cards, is_expired, parse_version, post_move_update, viewer_hashes
from app.domains.bookings.service.move_commit import commit_requested_date, courts_for, direct_date
from app.domains.bookings.service.move_expire import expire_now
from app.domains.bookings.service.move_preview import StoreOptions, _date_rows, _refusal, ask_set, open_token, preview_coach_move
from app.domains.bookings.service.move_roster import _insert_change, _insert_dates, _supersede_open, hashes_for, roster_players
from app.domains.bookings.service.records import add_effects, as_dt, lock_session, no_effects
from app.domains.schedule.schemas import CoachMoveAsk
from app.domains.schedule.service.sessions import require_own_session

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import (
        CoachMovePreview,
        MoveCard,
        MoveChangeRow,
        MoveDateRef,
        MoveRequestOutcome,
    )
    from app.domains.schedule.schemas import CoachMoveNow, CoachMoveWish


def _refuse(reason: str, message: str, preview: CoachMovePreview) -> NoReturn:
    raise fail.conflict(message, {"reason": reason, "preview": preview})


def _check_wish(version: dict | None, preview: CoachMovePreview, wish: CoachMoveWish, roster: list[dict[str, Any]]) -> None:
    if version is None:
        _refuse("version_changed", "This changed in the meantime. Nothing was sent.", preview)
    echo = version.get("wish") or {}
    mine = {
        "sessionId": wish.session_id,
        "scope": wish.scope,
        "date": wish.date,
        "startTime": wish.start_time,
        "duration": wish.duration_minutes,
        "court": wish.place.court_id if wish.place else None,
        "text": wish.place.text if wish.place else None,
    }
    if echo != mine:
        _refuse("version_changed", "This changed in the meantime. Nothing was sent.", preview)
    if sorted(row["id"] for row in roster) != sorted(version.get("roster") or []):
        _refuse("players_changed", "The players or booking details changed. Check the request before sending.", preview)
    if sorted(f"{row['id']}:{row['priceCents']}:{row['paymentStatus']}" for row in roster) != sorted(version.get("prices") or []):
        _refuse("price_changed", "The price changed in the meantime. Nothing was sent.", preview)


def _need_reason(reason_key: str | None) -> None:
    if not reason_key:
        raise AppError("invalid_input", "Choose a reason first.", {"reason": "reason_required", "fields": [{"path": "reasonKey", "message": "Required"}]})


async def create_coach_request(db: Db, provider_id: str, user_id: str, body: CoachMoveAsk) -> MoveRequestOutcome:
    wish = body.wish
    preview = await preview_coach_move(db, provider_id, wish)
    if preview["refusal"]:
        _refuse(preview["refusal"]["reason"], "This can’t move there. Pick another day or time.", preview)
    if preview["clashes"] and not body.allow_overlap:
        _refuse("clash", "You’re busy then. Move anyway, or pick another time.", preview)
    if preview["reasonNeeded"]:
        _need_reason(body.reason_key)
    if preview["kind"] == "one_on_one" and not body.if_declined and not preview["onlyInvited"]:
        raise AppError(
            "invalid_input",
            "Choose what happens if they decline.",
            {"reason": "if_declined_required", "fields": [{"path": "ifDeclined", "message": "Required"}]},
        )
    if preview["kind"] == "class" and body.if_declined:
        fields = {"reason": "if_declined_forbidden", "fields": [{"path": "ifDeclined", "message": "Leave it out for a class."}]}
        raise AppError("invalid_input", "A class never asks what happens on decline.", fields)
    sessions = [await require_own_session(db, provider_id, entry["sessionId"]) for entry in preview["dates"]]
    rosters = [await db.query(repo.SESSION_ROSTER_OPEN, [one["id"], list(OPEN_STATUSES)]) for one in sessions]
    roster = [row for own in rosters for row in own]
    _check_wish(open_token(body.version), preview, wish, roster)
    courts = await courts_for(db, provider_id, sessions, wish)
    if not ask_set(roster):
        async with tx() as t:
            moved = [
                await direct_date(t, provider_id, one, entry, courts, body.allow_overlap, body.reason_key, body.note)
                for one, entry in zip(sessions, preview["dates"], strict=True)
            ]
        return {"card": None, "movedDates": moved}
    return await _store_request(db, provider_id, user_id, preview, roster, StoreOptions(body=body, courts=courts, wish=wish))


async def _store_request(
    db: Db, provider_id: str, user_id: str, preview: CoachMovePreview, roster: list[dict[str, Any]], opts: StoreOptions, at_once: bool = False
) -> MoveRequestOutcome:
    body = opts.body
    change_id = new_id("chg")
    dates = _date_rows(preview, change_id, opts.courts)
    asked = ask_set(roster)
    keys = ("playerId", "id", "status", "priceCents", "paymentStatus")
    players = [{**{key: row[key] for key in keys}, "feeShareCents": row.get("feeShareCents")} for row in asked]
    hashes = await hashes_for(db, dates, players)

    async def _store(t: Db) -> dict[str, Any]:
        if body.supersedes:
            await _supersede_open(t, provider_id, body.supersedes)
        for date in dates:
            assert date["newStartsAt"] is not None and date["newEndsAt"] is not None
            locked = await lock_session(t, date["sessionId"] or "")
            refused = await _refusal(t, locked, as_dt(date["newStartsAt"]), as_dt(date["newEndsAt"]), opts.ignore)
            if refused:
                _refuse(refused["reason"], "This can’t move there. Pick another day or time.", await preview_coach_move(t, provider_id, opts.wish))
        viewer = {"kind": "family" if opts.asked_by == "player" else "coach", "userId": user_id}
        for date in dates:
            if date["sessionId"] is None:
                continue
            open_change = await maybe_one(t, repo.NEWEST_OPEN_FOR_SESSION, [date["sessionId"]])
            if open_change is None or open_change["id"] == body.supersedes:
                continue
            if is_expired(open_change, clock.business_now()):
                await t.query(repo.END_CHANGE, [open_change["id"], "ended", "expired", None])
                for old_date in await t.query(repo.DATES_OF, [open_change["id"]]):
                    if old_date["state"] == "open":
                        await t.query(repo.SET_DATE_STATE, [old_date["id"], "stayed"])
                await post_move_update(t, open_change["id"])
                continue
            card = await build_card(t, open_change, viewer)
            raise fail.conflict("There's already an open request for this lesson.", {"reason": "request_open", "card": card})
        await _insert_change(t, provider_id, user_id, preview, body, change_id, hashes, opts.asked_by)
        if body.supersedes:
            await t.query(repo.REPLACE_CHANGE, [body.supersedes, "replaced", change_id])
            for date in await t.query(repo.DATES_OF, [body.supersedes]):
                if date["state"] == "open":
                    await t.query(repo.SET_DATE_STATE, [date["id"], "stayed"])
            if not at_once:
                await post_move_update(t, body.supersedes)
        await _insert_dates(t, change_id, dates, asked)
        if opts.asked_by != "player":
            await t.query(repo.OWN_SEEN, [change_id, user_id])
        if at_once:
            return await move_stored(t, change_id, user_id)
        [change] = await t.query(repo.GET_CHANGE, [change_id])
        moved: list[MoveDateRef] = []
        for date in dates:
            own = await t.query(repo.SESSION_ROSTER_OPEN, [date["sessionId"], list(OPEN_STATUSES)])
            if date["state"] == "open" and not ask_set(own):
                ref, _ = await commit_requested_date(t, change, date, {})
                moved.append(ref)
        card = await build_card(t, change, viewer)
        await post_move_update(t, change_id)
        return {"result": {"card": card, "movedDates": moved}, "effects": no_effects()}

    return await with_effects(db, _store)


async def get_coach_card(db: Db, provider_id: str, user_id: str, change_id: str) -> MoveCard:
    change = await maybe_one(db, repo.GET_CHANGE, [change_id])
    if change is None or change["providerId"] != provider_id:
        raise fail.not_found("Request")
    return await build_card(db, change, {"kind": "coach", "userId": user_id})


async def _refuse_card(reason: str, message: str, t: Db, change: MoveChangeRow, user_id: str) -> NoReturn:
    raise fail.conflict(message, {"reason": reason, "card": await build_card(t, change, {"kind": "coach", "userId": user_id})})


async def _check_coach_version(t: Db, change: MoveChangeRow, user_id: str, version: str | None) -> None:
    if version is None:
        return
    seen = parse_version(version)
    if seen is None:
        await _refuse_card("version_changed", "This changed in the meantime. Nothing was sent.", t, change, user_id)
    _seq, roster, price = seen
    now_roster, now_price = await viewer_hashes(t, change, {"kind": "coach", "userId": user_id})
    if roster != now_roster:
        await _refuse_card("players_changed", "The players or booking details changed. Check before sending.", t, change, user_id)
    if price != now_price:
        await _refuse_card("price_changed", "The price changed in the meantime. Nothing was sent.", t, change, user_id)
    if _seq != change["seq"]:
        await _refuse_card("version_changed", "This changed in the meantime. Nothing was sent.", t, change, user_id)


async def coach_move_now(db: Db, provider_id: str, user_id: str, body: CoachMoveNow) -> MoveRequestOutcome:
    wish = body.wish
    preview = await preview_coach_move(db, provider_id, wish)
    if preview["refusal"]:
        _refuse(preview["refusal"]["reason"], "This can’t move there. Pick another day or time.", preview)
    if preview["clashes"] and not body.allow_overlap:
        _refuse("clash", "You’re busy then. Move anyway, or pick another time.", preview)
    if preview["kind"] != "class":
        raise fail.bad_request("Only a class or camp day can move at once. Ask the other person instead.", {"reason": "one_on_one_only"})
    if preview["reasonNeeded"]:
        _need_reason(body.reason_key)
    sessions = [await require_own_session(db, provider_id, entry["sessionId"]) for entry in preview["dates"]]
    rosters = [await db.query(repo.SESSION_ROSTER_OPEN, [one["id"], list(OPEN_STATUSES)]) for one in sessions]
    roster = [row for own in rosters for row in own]
    _check_wish(open_token(body.version), preview, wish, roster)
    courts = await courts_for(db, provider_id, sessions, wish)
    if not ask_set(roster):
        async with tx() as t:
            moved = [
                await direct_date(t, provider_id, one, entry, courts, body.allow_overlap, body.reason_key, body.note)
                for one, entry in zip(sessions, preview["dates"], strict=True)
            ]
        return {"card": None, "movedDates": moved}
    ask = CoachMoveAsk(
        wish=wish,
        version=body.version,
        reason_key=body.reason_key,
        note=body.note,
        if_declined=None,
        allow_overlap=body.allow_overlap,
        supersedes=body.supersedes,
    )
    return await _store_request(db, provider_id, user_id, preview, roster, StoreOptions(body=ask, courts=courts, wish=wish), at_once=True)


async def move_stored(t: Db, change_id: str, user_id: str) -> dict[str, Any]:
    [change] = await t.query(repo.LOCK_CHANGE, [change_id])
    answers = {a["playerId"]: a for a in await t.query(repo.ANSWERS_OF, [change_id])}
    return await _move_open(t, change, user_id, answers)


async def _move_open(t: Db, change: MoveChangeRow, user_id: str, answers: dict[str, Any]) -> dict[str, Any]:
    from app.domains.events.service.day_move import commit_requested_day

    moved: list[MoveDateRef] = []
    effects = no_effects()
    for date in await t.query(repo.DATES_OF, [change["id"]]):
        if date["state"] != "open":
            continue
        if date["dayId"] is not None:
            ref, found = await commit_requested_day(t, change, date, answers)
        else:
            ref, found = await commit_requested_date(t, change, date, answers)
            yes = [player_id for player_id, answer in answers.items() if answer["answer"] == "yes"]
            await t.query(repo.MARK_MOVED_BOOKED, [date["sessionId"], list(OPEN_STATUSES), yes])
        add_effects(effects, found)
        moved.append(ref)
    await t.query(repo.TOLD_PENDING, [change["id"]])
    await t.query(repo.APPLY_CHANGE, [change["id"], "applied", "move_now"])
    await post_move_update(t, change["id"])
    [fresh] = await t.query(repo.GET_CHANGE, [change["id"]])
    result: MoveRequestOutcome = {"card": await build_card(t, fresh, {"kind": "coach", "userId": user_id}), "movedDates": moved}
    return {"result": result, "effects": effects}


async def request_move_now_flow(db: Db, provider_id: str, user_id: str, change_id: str, version: str, seen_answered: int) -> MoveRequestOutcome:
    change = await maybe_one(db, repo.GET_CHANGE, [change_id])
    if change is None or change["providerId"] != provider_id:
        raise fail.not_found("Request")
    if is_expired(change, clock.business_now()):
        ended = await expire_now(db, change_id)
        viewer = {"kind": "coach", "userId": user_id}
        raise fail.conflict("This request already ended.", {"reason": "request_ended", "card": await build_card(db, ended, viewer)})

    async def _run(t: Db) -> dict[str, Any]:
        rows = await t.query(repo.LOCK_CHANGE, [change_id])
        if not rows or rows[0]["state"] != "open":
            await _refuse_card("request_ended", "This request already ended.", t, rows[0] if rows else change, user_id)
        locked = rows[0]
        if locked["kind"] != "class":
            raise fail.bad_request("Only a class or camp day can move at once.", {"reason": "one_on_one_only"})
        await _check_coach_version(t, locked, user_id, version)
        answers = {a["playerId"]: a for a in await t.query(repo.ANSWERS_OF, [change_id])}
        counted = sum(1 for a in answers.values() if a["answer"] in ("yes", "no"))
        if counted != seen_answered:
            await _refuse_card("version_changed", "An answer came in meanwhile. Nothing moved yet.", t, locked, user_id)
        return await _move_open(t, locked, user_id, answers)

    return await with_effects(db, _run)


async def retract_request(db: Db, provider_id: str, user_id: str, change_id: str, version: str) -> MoveCard:
    async with tx() as t:
        rows = await t.query(repo.LOCK_CHANGE, [change_id])
        if not rows or rows[0]["providerId"] != provider_id:
            raise fail.not_found("Request")
        change = rows[0]
        if change["state"] != "open" or is_expired(change, clock.business_now()):
            await _refuse_card("request_ended", "This request already ended.", t, change, user_id)
        if change["askedBy"] != "coach":
            raise fail.bad_request("Only your own requests can be taken back.", {"reason": "not_yours"})
        await _check_coach_version(t, change, user_id, version)
        await t.query(repo.END_CHANGE, [change_id, "ended", "kept", user_id])
        for date in await t.query(repo.DATES_OF, [change_id]):
            if date["state"] == "open":
                await t.query(repo.SET_DATE_STATE, [date["id"], "stayed"])
        await post_move_update(t, change_id)
        from app.domains.todo.service.move_endings import write_move_ended

        await write_move_ended(t, change_id, "kept", user_id, get_move_cards)
        [fresh] = await t.query(repo.GET_CHANGE, [change_id])
        return await build_card(t, fresh, {"kind": "coach", "userId": user_id})


async def get_family_card(db: Db, actor: Actor, change_id: str, link: str | None) -> MoveCard:
    change = await maybe_one(db, repo.GET_CHANGE, [change_id])
    if change is None:
        raise fail.not_found("Request")
    user_id = actor.get("userId") or ""
    dates = await db.query(repo.DATES_OF, [change["id"]])
    everyone = await roster_players(db, dates)
    mine = [p for p in everyone if p["bookedByUserId"] == user_id]
    if link and not mine:
        mine = [p for p in everyone if verify_booking_token(p["id"], link)]
        if mine:
            user_id = mine[0]["bookedByUserId"]
    if not mine:
        answers = await db.query(repo.ANSWERS_OF, [change["id"]])
        if not [a for a in answers if a["familyUserId"] == user_id]:
            raise fail.not_found("Request")
    return await build_card(db, change, {"kind": "family", "userId": user_id})
