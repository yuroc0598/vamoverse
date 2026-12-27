from __future__ import annotations

import re
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from app.core import clock
from app.core.db import Db
from app.domains.accounts.types import Actor
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.bookings.service.move_cards import get_move_cards
from app.domains.calendar.types import Action, TodoCardX
from app.domains.todo.repo import move_items as repo
from app.domains.todo.service.card_parts import civil_day, day_parts, open_, person, rule_day, short_time, span_range, title_main
from app.domains.todo.service.move_words import (
    ANSWER_SHEET,
    CANCEL_NOUN,
    DATE_NOUNS,
    booking_path,
    move_head,
    move_item,
    move_old_text,
    move_shifts,
    move_what,
)
from app.shared import time as time_
from app.shared.format_groups import name_list
from app.shared.names import first_name

__all__ = ["ANSWER_SHEET", "CANCEL_NOUN", "DATE_NOUNS", "booking_path", "move_head", "move_item", "move_old_text", "move_shifts", "move_what"]


def move_now_text(first: dict[str, Any] | None, time_moves: bool, place_moves: bool, timezone: str) -> str:
    if not first:
        return ""
    bits = []
    if time_moves:
        bits.append(move_span(first["new"]["startsAt"], first["new"]["endsAt"], timezone))
    if place_moves:
        bits.append(first["new"].get("place") or "")
    return " · ".join(b for b in bits if b)


def move_old_span(first: dict[str, Any] | None, timezone: str) -> str:
    if not first:
        return ""
    if "time" not in (first.get("changes") or []):
        return first["old"].get("place") or ""
    zone = ZoneInfo(timezone)
    day = civil_day(first["old"]["startsAt"].astimezone(zone).date().isoformat())
    return f"{day} · {span_range(first['old']['startsAt'], first['old']['endsAt'], timezone)}"


def move_day(date: Any) -> dict[str, Any]:
    changed = not same_day(date["old"]["startsAt"], date["new"]["startsAt"], date["timezone"])
    if "place" in (date.get("changes") or []):
        return day_parts(date["new"]["startsAt"], date["timezone"], changed, date["old"].get("place") or "", date["new"].get("place") or "")
    return day_parts(date["new"]["startsAt"], date["timezone"], changed)


def answer_action(key: str, label: str, change_id: str, version: str, answers: list[dict[str, str]], primary: bool) -> Action:
    return {
        "key": key,
        "label": label,
        "style": "primary" if primary else "secondary",
        "command": "moves.answer",
        "input": {"changeId": change_id},
        "request": {
            "method": "POST",
            "path": f"/v1/move-requests/{change_id}/answers",
            "body": {"version": version, "answers": answers},
        },
        "path": None,
        "confirm": None,
    }


def same_day(old: datetime, new: datetime, timezone: str) -> bool:
    zone = ZoneInfo(timezone)
    return old.astimezone(zone).date() == new.astimezone(zone).date()


def move_span(starts_at: datetime, ends_at: datetime, timezone: str) -> str:
    day = time_.format_date_time(starts_at, timezone, {"hour": None, "minute": None})
    new_time = short_time(ends_at, timezone)
    old_time = short_time(starts_at, timezone)
    m = re.search(r" (AM|PM)\Z", old_time)
    if m:
        old_time = old_time[: m.start()] + ("" if new_time.endswith(m.group(0)) else m.group(0))
    return f"{day} · {old_time}–{new_time}"


def request_card(card: Any) -> TodoCardX:
    pending = [p for p in card["players"] if "answer" in p["allowed"]]
    dates = card["dates"]
    first = dates[0] if dates else None
    title = title_main(first["title"]) if first else "Lesson"
    timezone = first["timezone"] if first else "America/Los_Angeles"
    time_changed = any("time" in (d.get("changes") or []) for d in dates)
    place_changed = any("place" in (d.get("changes") or []) for d in dates)
    what = "the time and place" if time_changed and place_changed else ("the place" if place_changed else "the time")
    if len(pending) > 1:
        actions = [open_("answerEach", "Answer for each child", ANSWER_SHEET.format(change_id=card["changeId"]))]
    elif len(dates) > 1:
        actions = [open_("reviewDates", f"Review {len(dates)} dates", booking_path(card))]
    else:
        [player] = pending
        accept = answer_action("accept", "Accept change", card["changeId"], card["version"], [{"playerId": player["playerId"], "choice": "yes"}], True)
        if card["kind"] == "one_on_one" and card["ifDeclined"] != "cancel":
            decline = answer_action("decline", "Decline", card["changeId"], card["version"], [{"playerId": player["playerId"], "choice": "no"}], False)
        else:
            decline = open_("decline", "Decline", ANSWER_SHEET.format(change_id=card["changeId"]), "secondary")
        actions = [accept, decline]
    new_when = time_.format_date_time(first["new"]["startsAt"], timezone) if first else ""
    return {
        "id": f"move_request:{card['changeId']}",
        "kind": "move_request",
        "badge": True,
        "path": ANSWER_SHEET.format(change_id=card["changeId"]),
        "person": person(card["askedByName"], None),
        "r6": {
            "title": title,
            "context": new_when,
            "group": "reply",
            "dueAt": card["answerBy"],
            "change": card,
            "days": [move_day(d) for d in dates],
            "sessionKind": first["kind"] if first else None,
            "people": [{"playerId": p["playerId"], "name": p["name"]} for p in pending],
            "reason": card["reason"],
            "note": card["note"],
            "rule": move_rule(card, pending),
        },
        "text": f"{first_name(card['askedByName'])} asks to change {what}.",
        "actions": actions,
    }


def _needs_coach_name(card: Any, own_ids: set[str]) -> bool:
    dates = card.get("dates") or []
    first = dates[0] if dates else None
    if not first or first.get("kind") not in ("lesson", "hitting") or card.get("askedBy") == "coach":
        return False
    return any(p["playerId"] in own_ids for p in card.get("players") or [])


async def move_coach_names(t: Db, cards: list[Any], own_ids: set[str]) -> dict[str, str]:
    wanted = [c["changeId"] for c in cards if _needs_coach_name(c, own_ids)]
    if not wanted:
        return {}
    rows = await t.query(repo.MOVE_COACH_NAMES, [wanted])
    return {r["id"]: r["name"] for r in rows}


def move_title_parts(card: Any, own_ids: set[str], coach_names: dict[str, str]) -> tuple[str | None, str | None]:
    dates = card.get("dates") or []
    first = dates[0] if dates else None
    main = title_main(first["title"]) if first else None
    if not first:
        return None, None
    mine = [p for p in card.get("players") or [] if p["playerId"] in own_ids]
    if mine and first.get("kind") in ("lesson", "hitting"):
        name = card.get("askedByName") if card.get("askedBy") == "coach" else coach_names.get(card["changeId"])
        coach = first_name(name or "")
        return main, f"with {coach}" if coach else None
    pending = [p for p in card.get("players") or [] if "answer" in (p.get("allowed") or [])] or card.get("players") or []
    kids = name_list([first_name(p["name"]) for p in pending])
    return main, f"for {kids}" if kids else None


def move_rule(card: Any, pending: list[dict[str, Any]]) -> str | None:
    dates = card.get("dates") or []
    first = dates[0] if dates else None
    if not first:
        return None
    want = [p["playerId"] for p in pending] or [p["playerId"] for p in card.get("players") or []]
    terms = None
    for booking in first.get("bookings") or []:
        if booking.get("playerId") in want:
            terms = booking.get("ifMoves")
            break
    if terms is None and first.get("bookings"):
        terms = first["bookings"][0].get("ifMoves")
    free = (terms or {}).get("freeCancelUntil")
    if free is None:
        return None
    if clock.ms(free) <= clock.ms(clock.business_now()):
        return "Too late to cancel for free."
    return f"Free to cancel until {rule_day(free, first.get('timezone') or 'America/Los_Angeles')}."


async def move_request_cards(db: Db, actor: Actor) -> list[TodoCardX]:
    rows = await db.query(repo.OPEN_CHANGES_FOR, [actor["userId"], clock.business_now(), list(OPEN_STATUSES)])
    if not rows:
        return []
    cards = await get_move_cards(db, [r["id"] for r in rows], actor["userId"])
    pids = [p["playerId"] for card in cards.values() for p in card.get("players") or []]
    own_ids = {r["id"] for r in await db.query(repo.MOVE_OWN_PLAYERS, [actor["userId"], pids])} if pids else set()
    coach_names = await move_coach_names(db, list(cards.values()), own_ids)
    out = []
    for card in cards.values():
        if "answer" not in card["allowed"]:
            continue
        built = request_card(card)
        main, for_part = move_title_parts(card, own_ids, coach_names)
        if main:
            built["r6"]["titleMain"] = main
        if for_part:
            built["r6"]["titleFor"] = for_part
        out.append(built)
    return out


def ask_action(key: str, label: str, change_id: str, version: str, choice: str, primary: bool, confirm: Any = None) -> Action:
    return {
        "key": key,
        "label": label,
        "style": "primary" if primary else "secondary",
        "command": "moves.coachAnswer",
        "input": {"changeId": change_id, "choice": choice},
        "request": {
            "method": "POST",
            "path": f"/v1/coach/move-requests/{change_id}/answer",
            "body": {"version": version, "choice": choice},
        },
        "path": None,
        "confirm": confirm,
    }


def ask_card(card: Any) -> TodoCardX:
    dates = card["dates"]
    first = dates[0] if dates else None
    title = title_main(first["title"]) if first else "Lesson"
    timezone = first["timezone"] if first else "America/Los_Angeles"
    time_changed = any("time" in (d.get("changes") or []) for d in dates)
    place_changed = any("place" in (d.get("changes") or []) for d in dates)
    what = "the time and place" if time_changed and place_changed else ("the place" if place_changed else "the time")
    asker = first_name(card["askedByName"])
    new_when = time_.format_date_time(first["new"]["startsAt"], timezone) if first else ""
    cancel_noun = CANCEL_NOUN.get(first["kind"], "lesson") if first else "lesson"
    new_what = move_what(time_changed, place_changed)
    decline_confirm = (
        {
            "text": (
                f"{asker} chose to cancel if the new {new_what} doesn’t work. "
                f"If you decline, the {cancel_noun} on {move_span(first['old']['startsAt'], first['old']['endsAt'], timezone)} is cancelled. "
                f"{asker} isn’t charged. Anything already paid is refunded."
            ),
            "confirmLabel": "Decline and cancel lesson",
        }
        if card.get("ifDeclined") == "cancel" and first
        else None
    )
    return {
        "id": f"move_ask:{card['changeId']}",
        "kind": "move_ask",
        "badge": True,
        "path": booking_path(card),
        "person": person(card["askedByName"], None),
        "r6": {
            "title": title,
            "context": new_when,
            "group": "reply",
            "dueAt": card["answerBy"],
            "change": card,
            "days": [move_day(d) for d in dates],
            "sessionKind": first["kind"] if first else None,
            "people": [{"playerId": p["playerId"], "name": p["name"]} for p in card["players"]],
            "reason": card["reason"],
            "note": card["note"],
            "rule": move_rule(card, card["players"]),
        },
        "text": f"{asker} asks to change {what}.",
        "actions": [
            ask_action("accept", "Accept", card["changeId"], card["version"], "yes", True),
            ask_action("decline", "Decline", card["changeId"], card["version"], "no", False, decline_confirm),
        ],
    }


async def move_ask_cards(db: Db, actor: Actor, provider_id: str) -> list[TodoCardX]:
    rows = await db.query(repo.OPEN_ASKS_FOR, [provider_id, clock.business_now()])
    if not rows:
        return []
    cards = await get_move_cards(db, [r["id"] for r in rows], actor["userId"])
    pids = [p["playerId"] for card in cards.values() for p in card.get("players") or []]
    own_ids = {r["id"] for r in await db.query(repo.MOVE_OWN_PLAYERS, [actor["userId"], pids])} if pids else set()
    coach_names = await move_coach_names(db, list(cards.values()), own_ids)
    out = []
    for card in cards.values():
        built = ask_card(card)
        main, for_part = move_title_parts(card, own_ids, coach_names)
        if main:
            built["r6"]["titleMain"] = main
        if for_part:
            built["r6"]["titleFor"] = for_part
        out.append(built)
    return out


async def answered_moved_ids(db: Db, actor: Actor, booking_ids: list[str]) -> set[str]:
    if not booking_ids:
        return set()
    rows = await db.query(repo.ANSWERED_MOVED, [actor["userId"], booking_ids])
    return {r["id"] for r in rows}


async def move_now_cards(db: Db, actor: Actor, booking_ids: list[str]) -> dict[str, Any]:
    if not booking_ids:
        return {}
    rows = await db.query(repo.APPLIED_MOVE_NOW_FOR_BOOKINGS, [booking_ids])
    first: dict[str, str] = {}
    for r in rows:
        first.setdefault(r["bookingId"], r["changeId"])
    if not first:
        return {}
    cards = await get_move_cards(db, list(set(first.values())), actor["userId"])
    return {bid: cards[cid] for bid, cid in first.items() if cid in cards}


async def camp_move_now(db: Db, actor: Actor) -> dict[str, Any]:
    rows = await db.query(repo.TOLD_MOVE_NOW_FOR_DAYS, [actor["userId"], clock.business_now()])
    if not rows:
        return {}
    kids: dict[str, list[dict[str, Any]]] = {}
    for r in rows:
        kids.setdefault(r["changeId"], []).append({"playerId": r["playerId"], "playerName": r["playerName"], "self": bool(r["self"])})
    cards = await get_move_cards(db, list(kids), actor["userId"])
    return {cid: {"change": cards[cid], "kids": kids[cid]} for cid in kids if cid in cards}
