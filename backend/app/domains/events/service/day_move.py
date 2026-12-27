from __future__ import annotations

from collections.abc import Awaitable, Callable, Mapping
from datetime import datetime
from typing import TYPE_CHECKING, Any, cast

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import AppError, fail
from app.domains.events.repo import day_move as repo
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service.day_move_money import day_back_for, take_off_day_reg

if TYPE_CHECKING:
    from app.domains.bookings.types import (
        CoachMovePreview,
        MoveAnswerRow,
        MoveChangeRow,
        MoveDateRef,
        MoveDateRow,
        MoveRequestOutcome,
        PreviewClash,
        PreviewDate,
        PreviewRefusal,
    )
    from app.domains.settlement.types import Effects

    AtOnce = Callable[[Db, str, str], Awaitable[dict[str, Any]]]


async def refuse_day_overlap(t: Db, event_id: str, day_id: str, starts: datetime, ends: datetime) -> None:
    clash = await maybe_one(t, repo.SAME_CAMP_OVERLAP, [event_id, day_id, starts, ends])
    if clash:
        event = await maybe_one(t, repo.EVENT_TITLE, [event_id])
        title = (event or {}).get("title") or "This camp"
        raise fail.conflict(
            f"{title} already has a session then. Pick another day or time.",
            {"reason": "same_camp_overlap", "title": title, "startsAt": clash["startsAt"], "endsAt": clash["endsAt"]},
        )
    if await maybe_one(t, repo.OPEN_DAY_ASKING, [event_id, day_id, starts, ends]):
        raise fail.conflict(
            "You already asked to move another camp day there. Pick another day or time.",
            {"reason": "day_ask_open", "title": None, "startsAt": starts, "endsAt": ends},
        )


async def clash_days(t: Db, provider_id: str, event_id: str, starts: datetime, ends: datetime, time_zone: str, day_id: str | None = None) -> list[PreviewClash]:
    from app.domains.bookings.service.move_clashes import coach_clashes

    [coach] = await t.query(repo.PROVIDER_USER, [provider_id])
    return await coach_clashes(t, provider_id, coach["user_id"], starts, ends, time_zone, {"days": [day_id] if day_id else [], "event": event_id})


async def lock_day(t: Db, day_id: str) -> dict[str, Any]:
    await t.query(repo.LOCK_EVENT_OF_DAY, [day_id])
    rows = await t.query(repo.LOCK_DAY, [day_id])
    if not rows:
        raise fail.not_found("Day")
    return rows[0]


async def day_with_event(db: Db, day_id: str) -> dict[str, Any]:
    row = await maybe_one(db, repo.DAY_WITH_EVENT, [day_id])
    if row is None:
        raise fail.not_found("Day")
    return row


async def _day_place(db: Db, provider_id: str, day: dict[str, Any], place: dict[str, Any] | None) -> tuple[str | None, str | None, str | None, str | None]:
    from app.domains.coaches.service.courts import get_court

    old_court = day["dayCourtId"]
    old_text = day["dayPlace"]
    if not place or (place.get("courtId") is None and place.get("text") is None):
        return old_court, old_court, old_text, old_text
    if place.get("text") is not None:
        if place["text"] == old_text:
            return old_court, old_court, old_text, old_text
        return old_court, None, old_text, place["text"]
    court = await get_court(db, provider_id, place.get("courtId") or "")
    if court is None:
        raise fail.not_found("Court")
    return old_court, court["id"], old_text, court["name"]


async def mark_day_moved(t: Db, provider_id: str, day: Mapping[str, Any]) -> None:
    from app.domains.coaches.service.courts import get_court

    place = day.get("location_name")
    if day.get("court_id"):
        court = await get_court(t, provider_id, day["court_id"])
        place = court["name"] if court else place
    if place is None:
        [ev] = await t.query(repo.EVENT_PLACE, [day["event_id"]])
        if ev["courtId"]:
            court = await get_court(t, provider_id, ev["courtId"])
            place = court["name"] if court else ev["place"]
        else:
            place = ev["place"]
    await t.query(repo.MARK_DAY_MOVED, [day["id"], day["starts_at"], day["ends_at"], place])


async def commit_requested_day(t: Db, change: MoveChangeRow, date: MoveDateRow, answers: dict[str, MoveAnswerRow]) -> tuple[MoveDateRef, Effects]:
    from app.domains.bookings.repo import move_requests as move_repo
    from app.domains.bookings.service.records import as_dt
    from app.domains.coaches.service.courts import get_court

    day = await lock_day(t, date["dayId"] or "")
    assert date["newStartsAt"] is not None and date["newEndsAt"] is not None
    if day["status"] != "scheduled" or date["oldStartsAt"] is None or clock.ms(day["starts_at"]) != clock.ms(as_dt(date["oldStartsAt"])):
        raise fail.conflict("The time changed in the meantime. Nothing moved.", {"reason": "time_changed"})
    await refuse_day_overlap(t, day["event_id"], day["id"], as_dt(date["newStartsAt"]), as_dt(date["newEndsAt"]))
    await t.query(
        repo.UPDATE_DAY,
        [day["id"], date["newStartsAt"], date["newEndsAt"], date["newCourtId"], date["newPlace"]],
    )
    await mark_day_moved(t, change["providerId"], day)
    effects = records_svc.no_effects()
    for player_id, answer in answers.items():
        if answer["answer"] != "no":
            continue
        reg = await maybe_one(t, repo.REG_ON_DAY, [day["event_id"], day["id"], player_id])
        if reg is None:
            continue
        lost = await take_off_day_reg(t, change["id"], change.get("note"), change.get("askedByUserId", ""), reg, day["id"], date["id"])
        records_svc.add_effects(effects, lost)
    await t.query(move_repo.SET_DATE_STATE, [date["id"], "moved"])
    [fresh] = await t.query(repo.DAY_BY_ID, [day["id"]])
    place = date["newPlace"]
    if date["newCourtId"]:
        court = await get_court(t, change["providerId"], date["newCourtId"])
        place = court["name"] if court else fresh["locationName"]
    elif place is None:
        place = fresh["locationName"]
    return {"dayId": day["id"], "startsAt": fresh["startsAt"], "endsAt": fresh["endsAt"], "place": place}, effects


def _day_bounds(day: dict[str, Any], timezone: str, date: str | None, start_time: str | None, end_time: str | None) -> tuple[datetime, datetime]:
    from app.shared import time as ttime

    local = ttime.zoned_parts(day["startsAt"], timezone)
    starts = ttime.zoned_to_utc(date or str(local["date"]), start_time or str(local["time"]), timezone)
    ends = ttime.zoned_to_utc(date or str(local["date"]), end_time, timezone) if end_time is not None else starts + (day["endsAt"] - day["startsAt"])
    return starts, ends


async def preview_day_move(db: Db, provider_id: str, event_id: str, day_id: str, wish: dict[str, Any]) -> CoachMovePreview:
    from app.domains.bookings.repo import move_requests as move_repo
    from app.domains.bookings.service.move_preview import ask_set

    if not await maybe_one(db, repo.OWN_DAY, [day_id, event_id, provider_id]):
        raise fail.not_found("Day")
    day = await day_with_event(db, day_id)
    if day["status"] != "scheduled" or clock.ms(day["startsAt"]) <= clock.ms(clock.business_now()):
        raise fail.conflict("This day has started, so it can’t be moved.", {"reason": "session_started"})
    starts, ends = _day_bounds(day, day["timezone"], wish.get("date"), wish.get("startTime"), wish.get("endTime"))
    old_court, new_court, old_place, new_place = await _day_place(db, provider_id, day, wish.get("place"))
    if clock.ms(starts) == clock.ms(day["startsAt"]) and clock.ms(ends) == clock.ms(day["endsAt"]) and new_court == old_court and new_place == old_place:
        raise fail.bad_request("Pick a new day, time or place.", {"reason": "no_change"})
    roster = await db.query(repo.DAY_ROSTER, [event_id, day_id])
    refusal: PreviewRefusal | None
    try:
        await refuse_day_overlap(db, event_id, day_id, starts, ends)
        refusal = None
    except AppError as blocked:
        details = blocked.details or {}
        refusal = {
            "reason": blocked.reason or "same_camp_overlap",
            "title": details.get("title"),
            "startsAt": details.get("startsAt"),
            "endsAt": details.get("endsAt"),
        }
    if clock.ms(starts) <= clock.ms(clock.business_now()):
        refusal = {"reason": "time_passed", "title": None, "startsAt": None, "endsAt": None}
    from app.shared import time as ttime

    if clock.ms(ends) <= clock.ms(starts) or str(ttime.zoned_parts(ends, day["timezone"])["date"]) != str(ttime.zoned_parts(starts, day["timezone"])["date"]):
        refusal = {"reason": "ends_after_midnight", "title": None, "startsAt": None, "endsAt": None}
    asked = ask_set(roster)
    families = sorted({row["bookedByUserId"] for row in asked})
    users = {row["id"]: row["userId"] for row in await db.query(move_repo.ASKED_PLAYER_USERS, [[row["playerId"] for row in asked]])} if asked else {}
    snapshot = {
        "wish": {
            "dayId": day_id,
            "date": wish.get("date"),
            "startTime": wish.get("startTime"),
            "endTime": wish.get("endTime"),
            "place": wish.get("place"),
        },
        "dates": {day_id: {"old": clock.ms(day["startsAt"]), "new": [clock.ms(starts), clock.ms(ends)]}},
        "roster": sorted(row["id"] for row in roster),
        "prices": sorted(f"{row['id']}:{row['priceCents']}:{row['paymentStatus']}" for row in roster),
        "refusal": (refusal or {}).get("reason"),
    }
    dates: list[PreviewDate] = [
        {
            "dayId": day["id"],
            "title": day["eventTitle"],
            "kind": "tournament" if day["eventKind"] == "match" else "camp",
            "old": {"startsAt": day["startsAt"], "endsAt": day["endsAt"], "place": old_place},
            "new": {"startsAt": starts, "endsAt": ends, "place": new_place},
            "booked": len(asked),
        }
    ]
    out: CoachMovePreview = {
        "version": _day_token(snapshot),
        "kind": "class",
        "onlyInvited": False,
        "reasonNeeded": bool(roster),
        "booked": {
            "families": len(families),
            "players": len(asked),
            "names": await _answerer_names(db, asked, users),
            "countAs": "families" if any(users.get(row["playerId"]) != row["bookedByUserId"] for row in asked) else "players",
        },
        "dates": dates,
        "clashes": await clash_days(db, provider_id, event_id, starts, ends, day["timezone"], day_id),
        "refusal": refusal,
    }
    return out


async def _answerer_names(db: Db, asked: list[dict[str, Any]], users: dict[str, str]) -> list[str]:
    from app.domains.bookings.repo import move_requests as move_repo
    from app.shared.names import first_name

    if not any(users.get(row["playerId"]) != row["bookedByUserId"] for row in asked):
        return [first_name(row["playerName"]) for row in asked]
    out = []
    for uid in dict.fromkeys(row["bookedByUserId"] for row in asked):
        row = await maybe_one(db, move_repo.USER_NAME, [uid])
        out.append(first_name((row or {}).get("name") or ""))
    return out


def _day_token(snapshot: dict) -> str:
    import base64

    from app.core import json as codec

    return base64.urlsafe_b64encode(codec.text(snapshot).encode()).decode()


async def _check_day_version(version: dict | None, preview: CoachMovePreview, wish: dict[str, Any], roster: list[dict[str, Any]]) -> None:

    if version is None:
        raise fail.conflict("This changed in the meantime. Nothing was sent.", {"reason": "version_changed"})
    echo = version.get("wish") or {}
    mine = {
        "dayId": wish.get("dayId"),
        "date": wish.get("date"),
        "startTime": wish.get("startTime"),
        "endTime": wish.get("endTime"),
        "place": wish.get("place"),
    }
    if echo != mine:
        raise fail.conflict("This changed in the meantime. Nothing was sent.", {"reason": "version_changed"})
    if sorted(row["id"] for row in roster) != sorted(version.get("roster") or []):
        raise fail.conflict("The players or booking details changed. Check the request before sending.", {"reason": "players_changed"})
    if sorted(f"{row['id']}:{row['priceCents']}:{row['paymentStatus']}" for row in roster) != sorted(version.get("prices") or []):
        raise fail.conflict("The price changed in the meantime. Nothing was sent.", {"reason": "price_changed"})


async def _refuse_open_day_ask(t: Db, day_id: str, supersedes: str | None, user_id: str) -> None:
    from app.domains.bookings.repo import move_requests as move_repo
    from app.domains.bookings.service.move_cards import build_card, is_expired, post_move_update

    open_ask = await maybe_one(t, repo.NEWEST_OPEN_FOR_DAY, [day_id])
    if open_ask is None or open_ask["id"] == supersedes:
        return
    if is_expired(open_ask, clock.business_now()):
        await t.query(move_repo.END_CHANGE, [open_ask["id"], "ended", "expired", None])
        for old_date in await t.query(move_repo.DATES_OF, [open_ask["id"]]):
            if old_date["state"] == "open":
                await t.query(move_repo.SET_DATE_STATE, [old_date["id"], "stayed"])
        from app.domains.bookings.service.move_cards import get_move_cards
        from app.domains.todo.service.move_endings import write_move_ended

        await write_move_ended(t, open_ask["id"], "expired", None, get_move_cards)
        await post_move_update(t, open_ask["id"])
        return
    open_card = await build_card(t, open_ask, {"kind": "coach", "userId": user_id})
    raise fail.conflict("There's already an open request for this day.", {"reason": "request_open", "card": open_card})


def _day_date_rows(change_id: str, day_id: str, entry: PreviewDate, oc: str | None, nc: str | None, op: str | None, np: str | None) -> list[MoveDateRow]:
    from app.core.ids import new_id

    kinds = []
    if entry["new"]["startsAt"] != entry["old"]["startsAt"] or entry["new"]["endsAt"] != entry["old"]["endsAt"]:
        kinds.append("time")
    if nc != oc or np != op:
        kinds.append("place")
    return cast(
        "list[MoveDateRow]",
        [
            {
                "id": new_id("mdt"),
                "changeId": change_id,
                "sessionId": None,
                "dayId": day_id,
                "changes": kinds,
                "oldStartsAt": entry["old"]["startsAt"],
                "oldEndsAt": entry["old"]["endsAt"],
                "newStartsAt": entry["new"]["startsAt"],
                "newEndsAt": entry["new"]["endsAt"],
                "oldCourtId": oc,
                "newCourtId": nc,
                "oldPlace": op,
                "newPlace": np,
                "state": "open",
            }
        ],
    )


async def ask_day_move(
    db: Db, provider_id: str, user_id: str, event_id: str, day_id: str, body: dict[str, Any], at_once: AtOnce | None = None
) -> MoveRequestOutcome:
    from app.core.ids import new_id
    from app.domains.bookings.repo import move_requests as move_repo
    from app.domains.bookings.service.access import with_effects
    from app.domains.bookings.service.move_cards import build_card, post_move_update, store_back_for_date
    from app.domains.bookings.service.move_preview import ask_set, open_token
    from app.domains.bookings.service.move_roster import _insert_change, _insert_dates, _supersede_open, hashes_for

    wish = {"dayId": day_id, **body["wish"]}
    preview = await preview_day_move(db, provider_id, event_id, day_id, wish)
    roster = await db.query(repo.DAY_ROSTER, [event_id, day_id])
    await _check_day_version(open_token(body["version"]), preview, wish, roster)
    if preview["refusal"]:
        raise fail.conflict("This can’t move there. Pick another day or time.", {"reason": preview["refusal"]["reason"], "preview": preview})
    if preview["clashes"] and not body.get("allowOverlap"):
        raise fail.conflict("You’re busy then. Move anyway, or pick another time.", {"reason": "clash", "preview": preview})
    if preview["reasonNeeded"] and not body.get("reasonKey"):
        raise fail.bad_request("Choose a reason first.", {"reason": "reason_required"})
    if body.get("ifDeclined"):
        raise fail.bad_request("A camp day never asks what happens on decline.", {"reason": "if_declined_forbidden"})
    entry = preview["dates"][0]
    asked = ask_set(roster)

    async def _store(t: Db) -> dict[str, Any]:
        await t.query(repo.LOCK_OPEN_FOR_DAY, [day_id])
        locked = await lock_day(t, day_id)
        if all(row["bookedByUserId"] == user_id for row in asked):
            await refuse_day_overlap(t, event_id, day_id, entry["new"]["startsAt"], entry["new"]["endsAt"])
            oc, nc, op, np = await _day_place(
                t, provider_id, {"dayCourtId": locked.get("court_id"), "dayPlace": locked.get("location_name")}, (wish.get("place") or {})
            )
            await t.query(repo.UPDATE_DAY, [day_id, entry["new"]["startsAt"], entry["new"]["endsAt"], nc, np])
            await mark_day_moved(t, provider_id, locked)
            moved: MoveRequestOutcome = {
                "card": None,
                "movedDates": [{"dayId": day_id, "startsAt": entry["new"]["startsAt"], "endsAt": entry["new"]["endsAt"], "place": np}],
            }
            return {"result": moved, "effects": records_svc.no_effects()}
        change_id = new_id("chg")
        place_wish = wish.get("place") or {}
        oc, nc, op, np = await _day_place(t, provider_id, {"dayCourtId": locked.get("court_id"), "dayPlace": locked.get("location_name")}, place_wish)
        dates = _day_date_rows(change_id, day_id, entry, oc, nc, op, np)
        players = [
            {"playerId": row["playerId"], "id": row["id"], "status": row["status"], "priceCents": row["priceCents"], "paymentStatus": row["paymentStatus"]}
            for row in asked
        ]
        hashes = await hashes_for(t, dates, players)
        if body.get("supersedes"):
            await _supersede_open(t, provider_id, body["supersedes"])
        await refuse_day_overlap(t, event_id, day_id, entry["new"]["startsAt"], entry["new"]["endsAt"])
        await _refuse_open_day_ask(t, day_id, body.get("supersedes"), user_id)
        from types import SimpleNamespace

        ask_body = SimpleNamespace(reason_key=body.get("reasonKey"), note=body.get("note"), if_declined=None, supersedes=body.get("supersedes"))
        await _insert_change(t, provider_id, user_id, preview, cast(Any, ask_body), change_id, hashes, "coach")
        if body.get("supersedes"):
            await t.query(move_repo.REPLACE_CHANGE, [body["supersedes"], "replaced", change_id])
            for old in await t.query(move_repo.DATES_OF, [body["supersedes"]]):
                if old["state"] == "open":
                    await t.query(move_repo.SET_DATE_STATE, [old["id"], "stayed"])
        await _insert_dates(t, change_id, dates, asked)
        for row in asked:
            back = await day_back_for(t, row, day_id)
            await store_back_for_date(t, change_id, row["playerId"], dates[0]["id"], back)
        await t.query(move_repo.OWN_SEEN, [change_id, user_id])
        if at_once:
            return await at_once(t, change_id, user_id)
        [change] = await t.query(move_repo.GET_CHANGE, [change_id])
        card = await build_card(t, change, {"kind": "coach", "userId": user_id})
        await post_move_update(t, change_id)
        return {"result": {"card": card, "movedDates": []}, "effects": records_svc.no_effects()}

    return await with_effects(db, _store)
