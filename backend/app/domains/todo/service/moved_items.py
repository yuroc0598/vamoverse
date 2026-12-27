from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Any, cast
from zoneinfo import ZoneInfo

from app.core.text import fill
from app.domains.calendar.types import TodoCardX
from app.domains.todo.service.card_parts import SESSION_KIND, T, civil_day, day_parts, open_, person, run, short_time, span_range, title_main
from app.domains.todo.service.move_items import move_day, same_day
from app.domains.todo.service.move_words import booking_path
from app.domains.todo.types import TodoBooking
from app.shared import time as time_
from app.shared.format_groups import name_list
from app.shared.names import first_name


def _moved_title_many(main: str, kids: list[str], b: TodoBooking) -> tuple[str, str, str | None]:
    one_on_one = b["kind"] == "private" or b["kind"] == "hitting"
    if b["self"] and one_on_one:
        for_part: str | None = f"with {first_name(b['coach'])}"
    elif b["self"]:
        for_part = None
    elif kids:
        for_part = f"for {name_list(kids)}"
    else:
        for_part = f"for {first_name(b['playerName'] or '')}"
    return (main if not for_part else f"{main} {for_part}", main, for_part)


def _moved_spans(b: TodoBooking, change: dict | None) -> tuple[str, str | None, bool, datetime | None]:
    dates = (change.get("dates") or []) if change else []
    first = dates[0] if dates else None
    if first and "time" in (first.get("changes") or []) and first.get("old") and first.get("new"):
        span = moved_when(first["old"]["startsAt"], first["old"]["endsAt"], first["new"]["startsAt"], first["new"]["endsAt"], first["timezone"])
        return span, None, True, _charge_at(first, b["id"])
    if first and "place" in (first.get("changes") or []) and first.get("old") and first.get("new"):
        return "", f"{first['old'].get('place') or ''} \u2192 {first['new'].get('place') or ''}", False, None
    if b["movedFrom"]:
        new_time = short_time(b["startsAt"], b["timezone"])
        old_time = short_time(b["movedFrom"], b["timezone"])
        m = re.search(r" (AM|PM)\Z", old_time)
        if m:
            old_time = old_time[: m.start()] + ("" if new_time.endswith(m.group(0)) else m.group(0))
        new_date = time_.format_date_time(b["startsAt"], b["timezone"], {"hour": None, "minute": None})
        return f"{old_time} \u2192 {new_time} {new_date}", None, True, None
    return time_.format_date_time(b["startsAt"], b["timezone"], {"hour": None, "minute": None}), None, False, None


def _charge_at(first: dict[str, Any], booking_id: str) -> datetime | None:
    for booking in first.get("bookings") or []:
        if booking.get("bookingId") == booking_id:
            return (booking.get("ifMoves") or {}).get("chargeAt")
    return None


def camp_moved_card(change: dict[str, Any], kids: list[dict[str, Any]]) -> TodoCardX:
    first = (change.get("dates") or [])[0]
    head = kids[0]
    b = cast(
        "TodoBooking",
        {
            "id": f"camp:{change['changeId']}",
            "status": "confirmed",
            "playerName": head["playerName"],
            "offeringId": "",
            "playerId": head["playerId"],
            "kind": "group",
            "everyWeeks": None,
            "self": bool(head.get("self")),
            "title": first["title"],
            "coach": change.get("askedByName") or "",
            "coachPhoto": None,
            "movedFrom": None,
            "movedAt": None,
            "moveCourtAt": None,
            "moveTimeAt": None,
            "startsAt": first["new"]["startsAt"],
            "timezone": first["timezone"],
            "moved": True,
            "offerUntil": None,
            "locationName": first["new"].get("place"),
        },
    )
    return moved_card(b, booking_path(change), change, kids)


def moved_card(b: TodoBooking, path: str, change: dict | None = None, group: Sequence[Mapping[str, Any]] | None = None) -> TodoCardX:
    kids: Sequence[Mapping[str, Any]] = group if group is not None else [b]
    names: list[str] = []
    for k in kids:
        name = first_name(k["playerName"] or "")
        if name and name not in names:
            names.append(name)
    title, main, for_part = _moved_title_many(title_main(b["title"]), names, b)
    poss = T["my"] if b["self"] else (fill(T["kids"], kid=name_list(names)) if names else T["theirs"])
    span, place_move, time_moves, charge_at = _moved_spans(b, change)
    moved_text = f"{first_name(b['coach'])} moved {poss} {b['title']}."
    if span:
        moved_text += f" {span}"
    elif place_move:
        moved_text += f" {place_move}"
    place = b["locationName"] if b["locationName"] is not None else "a new court"
    dates = (change.get("dates") or []) if change else []
    first = dates[0] if dates else None
    rule = keeps_sentence(
        [] if b["self"] else names,
        bool(b["self"]),
        len(dates) > 1,
        time_moves,
        charge_at,
        b["timezone"],
    )
    r6: dict = {
        "title": title,
        "titleMain": main,
        "titleFor": for_part,
        "context": span or place_move or place,
        "rule": rule,
        "more": " ".join(p for p in [_same_change(dates), rule] if p),
    }
    if change:
        r6["change"] = {**change, "answerBy": None}
        r6["days"] = [move_day(d) for d in dates]
        r6["sessionKind"] = first["kind"] if first else None
        seen_people: set[str] = set()
        people: list[dict[str, str | None]] = []
        for k in kids:
            if k["playerId"] and k["playerId"] not in seen_people:
                seen_people.add(k["playerId"])
                people.append({"playerId": k["playerId"], "name": k["playerName"]})
        r6["people"] = people
        r6["reason"] = change["reason"]
        r6["note"] = change["note"]
    else:
        r6["days"] = [day_parts(b["startsAt"], b["timezone"], False)]
        r6["sessionKind"] = SESSION_KIND.get(b["kind"], "lesson")
        r6["people"] = [{"playerId": b["playerId"], "name": b["playerName"]}] if b["playerId"] else []
    if change:
        ok = run(
            "ok",
            T["ok"],
            "moves.okPlayers",
            {"changeId": change["changeId"], "version": change["version"], "playerIds": still_to_ok(change) or [p["playerId"] for p in change["players"]]},
        )
    else:
        ok = run("ok", T["ok"], "bookings.moveAnswer", {"bookingId": b["id"], "answer": "ok"})
    return {
        "id": f"move:{change['changeId']}" if change else f"move:{b['id']}",
        "kind": "move_ok",
        "badge": True,
        "path": path,
        "person": person(b["coach"], b["coachPhoto"]),
        "r6": r6,
        "text": moved_text,
        "actions": [
            ok,
            open_("cant", T["cantGo"], move_cant_path(change, path), "secondary"),
        ],
    }


def _same_change(dates: Sequence[Mapping[str, Any]]) -> str | None:
    days = [civil_day(d["new"]["startsAt"].astimezone(ZoneInfo(d["timezone"])).date().isoformat()).split(", ", 1)[1] for d in dates[1:]]
    return f"Same change on {name_list(days)}." if days else None


def keeps_sentence(kids: list[str], self: bool, several_dates: bool, time_moves: bool, charge_at: datetime | None, timezone: str) -> str:
    if self:
        head = "You keep the spot."
    elif not kids:
        head = "The player keeps the spot."
    elif len(kids) > 1:
        head = f"{name_list(kids)} keep the spots."
    elif several_dates:
        head = f"{kids[0]} keeps the spots."
    else:
        head = f"{kids[0]} keeps the spot."
    what = "time" if time_moves else "place"
    out = f"{head} If the new {what} doesn’t work, cancelling is free until it starts."
    if charge_at is not None and time_moves:
        out += f" The card is now charged on {civil_day(charge_at.astimezone(ZoneInfo(timezone)).date().isoformat())}."
    return out


def moved_when(old_start: datetime, old_end: datetime, new_start: datetime, new_end: datetime, timezone: str) -> str:
    zone = ZoneInfo(timezone)
    old_day = civil_day(old_start.astimezone(zone).date().isoformat())
    old_span = span_range(old_start, old_end, timezone)
    new_span = span_range(new_start, new_end, timezone)
    if same_day(old_start, new_start, timezone):
        return f"{old_day} · {old_span} → {new_span}"
    new_day = civil_day(new_start.astimezone(zone).date().isoformat())
    return f"{old_day} · {old_span} → {new_day} · {new_span}"


def still_to_ok(change: Mapping[str, Any]) -> list[str]:
    return [p["playerId"] for p in change.get("players") or [] if p.get("answer") == "told"]


def move_cant_path(change: Any | None, fallback: str) -> str:
    if not change:
        return fallback
    players = still_to_ok(change) or [p["playerId"] for p in change.get("players") or [] if p.get("playerId")]
    query = f"?player={players[0]}&from=/messages/todo" if len(players) == 1 else "?from=/messages/todo"
    return f"/moves/{change['changeId']}/cant-make-it{query}"
