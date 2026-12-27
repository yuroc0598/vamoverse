from __future__ import annotations

from typing import Any

from app.core.db import Db, maybe_one
from app.domains.bookings.repo import move_requests as moves_repo
from app.domains.chat.repo import moves as repo
from app.shared import time_display
from app.shared.names import first_name

ANSWER_WORDS = {"yes": "accepted", "no": "declined", "ok": "is OK with the new time", "seen": "is OK with the new time"}


SELF_WORDS = {"yes": "accepted", "no": "declined", "ok": "are OK with the new time", "seen": "are OK with the new time"}


def _answer_word(answer: str) -> str:
    if answer.startswith("cant"):
        return "can’t make it"
    return ANSWER_WORDS.get(answer, "answered")


def _answer_word_self(answer: str) -> str:
    if answer.startswith("cant"):
        return "can’t make it"
    return SELF_WORDS.get(answer, "answered")


def _occurrence(starts: Any, ends: Any, tz: str) -> str:
    return time_display.format_occurrence(starts, ends, tz) or ""


def _possessor(names: list[str]) -> str:
    if len(names) == 1:
        return f"{names[0]}’s"
    if len(names) == 2:
        return f"{names[0]} and {names[1]}’s"
    return f"{', '.join(names[:-1])} and {names[-1]}’s"


async def _players(t: Db, player_ids: list[str]) -> dict[str, dict[str, Any]]:
    if not player_ids:
        return {}
    rows = await t.query(repo.PLAYER_NAMES, [player_ids])
    return {r["id"]: {"name": first_name(r["name"]), "userId": r["userId"], "birthYear": r["birthYear"]} for r in rows}


async def _contexts(t: Db, dates: list[Any]) -> tuple[dict[str, Any], dict[str, Any], dict[str, str]]:
    session_ids = list(dict.fromkeys(d["sessionId"] for d in dates if d["sessionId"]))
    day_ids = list(dict.fromkeys(d["dayId"] for d in dates if d["dayId"]))
    court_ids = list(dict.fromkeys([d["newCourtId"] for d in dates if d["newCourtId"]] + [d["oldCourtId"] for d in dates if d["oldCourtId"]]))
    sessions = {r["id"]: r for r in await t.query(repo.SESSION_CONTEXT, [session_ids])} if session_ids else {}
    events = {r["id"]: r for r in await t.query(repo.DAY_EVENTS, [day_ids])} if day_ids else {}
    courts = {r["id"]: r["name"] for r in await t.query(repo.COURT_NAMES, [court_ids])} if court_ids else {}
    return sessions, events, courts


def _place(date: Any, courts: dict[str, str], session: Any | None, new: bool) -> str | None:
    text = date["newPlace"] if new else date["oldPlace"]
    if text:
        return text
    court_id = date["newCourtId"] if new else date["oldCourtId"]
    if court_id and courts.get(court_id):
        return courts[court_id]
    return session["place"] if session else None


def _items(
    players: dict[str, dict[str, Any]], answers: list[dict[str, Any]], family: str, noun: str, short: bool, self_ask: bool = False
) -> tuple[str, str, list[tuple[str, str]]]:
    mine = sorted({a["playerId"] for a in answers if a["familyUserId"] == family})
    names = [players[p]["name"] for p in mine if p in players]
    kids = [(players[p]["name"], p) for p in mine if p in players][:3]
    if short:
        item = noun
        return item, item, []
    if len(mine) == 1 and players.get(mine[0], {}).get("userId") == family:
        first = names[0] if names else "them"
        return f"the {noun}" if self_ask else f"{first}’s {noun}", f"your {noun}", kids
    possessor = _possessor(sorted(names)) if names else "their"
    item = f"{possessor} {noun}"
    return item, item, kids


def _compose(answers: list[dict[str, Any]], names: dict[str, str], word_of: Any = None) -> str:
    say = word_of or _answer_word
    groups: dict[str, list[str]] = {}
    for answer in answers:
        groups.setdefault(say(answer["answer"]), []).append(names.get(answer["playerId"], "them"))
    if len(groups) == 1:
        word, who = next(iter(groups.items()))
        return word if len(who) == len(answers) and len(answers) == 1 else f"{word} for {' and '.join(sorted(who))}"
    return " and ".join(f"{word} for {' and '.join(sorted(who))}" for word, who in sorted(groups.items()))


async def _answer_item(t: Db, change: dict[str, Any], answers: list[dict[str, Any]], family: str, title: str, session: Any | None) -> tuple[str, str]:
    if change["kind"] == "class":
        return title, title
    players = await _players(t, [a["playerId"] for a in answers])
    noun = "hitting session" if session and session["kind"] == "hitting" else "private lesson"
    item, item_self, _kids = _items(players, answers, family, noun, False, change["askedByUserId"] == family)
    return item, item_self


async def _answer_lines(
    t: Db, change: dict[str, Any], answers: list[dict[str, Any]], family: str, mine: list[dict[str, Any]], names: dict[str, str]
) -> tuple[str, str, str | None, str | None]:
    dates = await t.query(moves_repo.DATES_OF, [change["id"]])
    sessions, events, courts = await _contexts(t, dates)
    first = dates[0] if dates else None
    session = sessions.get(first["sessionId"]) if first and first["sessionId"] else None
    event = events.get(first["dayId"]) if first and first["dayId"] else None
    tz = (session or {"timezone": "America/Los_Angeles"})["timezone"]
    title = (session or {"title": "the lesson"})["title"]
    item, item_self = await _answer_item(t, change, answers, family, title, session)
    kind_word, when_text = _answer_detail(first, session, courts, tz)
    words = {a["answer"] for a in mine}
    pending = "" if change["state"] in ("applied", "ended") else ". Waiting for others"
    booking_id, booking_session = await _answer_booking(t, first, family)
    if words <= {"yes", "no"} and len({_answer_word(a["answer"]) for a in mine}) == 1 and kind_word:
        word = _answer_word(mine[0]["answer"])
        word_self = _answer_word_self(mine[0]["answer"])
        head = f"the new {kind_word} for {{}}: {when_text}{pending}"
        return f"{word} {head.format(item)}", f"{word_self} {head.format(item_self)}", booking_id, booking_session
    if mine and all(a["answer"].startswith("cant") for a in mine):
        if event:
            lines = await _cant_day_line(t, family, mine, first, event)
            if lines:
                return lines[0], lines[1], booking_id, booking_session
        elif change["kind"] == "class":
            line = await _cant_line(t, family, mine, first, title, tz)
            if line:
                return line, line, booking_id, booking_session
    fallback = pending or {"applied": ". The new time is set", "ended": ". The request is over"}.get(change["state"], "")
    return f"{_compose(mine, names)}{fallback}", f"{_compose(mine, names, _answer_word_self)}{fallback}", booking_id, booking_session


async def _cant_line(t: Db, family: str, mine: list[dict[str, Any]], first: Any, title: str, tz: str) -> str | None:
    slot = (first["newStartsAt"] or first["oldStartsAt"]) if first else None
    if slot is None:
        return None
    players = await _players(t, [a["playerId"] for a in mine])
    ids = sorted({a["playerId"] for a in mine})
    if len(ids) == 1 and players.get(ids[0], {}).get("userId") == family:
        spots = "a spot"
    else:
        kid_names = sorted(players[p]["name"] for p in ids if p in players)
        spots = f"{_possessor(kid_names)} spot" if len(ids) == 1 else f"{_possessor(kid_names)} spots"
    day = time_display.format_date_time(slot, tz, {"hour": None, "minute": None})
    at = time_display.format_time(slot, tz).replace(":00 ", " ")
    return f"cancelled {spots} in {title} on {day} at {at}"


async def _cant_day_line(t: Db, family: str, mine: list[dict[str, Any]], first: Any, event: dict[str, Any]) -> tuple[str, str] | None:
    slot = (first["newStartsAt"] or first["oldStartsAt"]) if first else None
    if slot is None:
        return None
    players = await _players(t, [a["playerId"] for a in mine])
    ids = sorted({a["playerId"] for a in mine})
    when = await _day_when(t, slot, event)
    if len(ids) == 1 and players.get(ids[0], {}).get("userId") == family:
        return f"cancelled the spot in {event['title']} on {when}", f"cancelled your spot in {event['title']} on {when}"
    ordered_ids = sorted((p for p in ids if p in players), key=lambda p: (players[p]["birthYear"] or 9999, players[p]["name"]))
    line = f"cancelled {_possessor([players[p]['name'] for p in ordered_ids])} spot in {event['title']} on {when}"
    return line, line


async def _day_when(t: Db, slot: Any, event: dict[str, Any]) -> str:
    day = time_display.format_date_time(slot, event["timezone"], {"hour": None, "minute": None})
    row = await maybe_one(t, repo.DAY_SESSION_COUNT, [event["event"], event["timezone"], slot])
    if row and (row["n"] or 0) > 1:
        at = time_display.format_time(slot, event["timezone"]).replace(":00 ", " ")
        return f"{day} at {at}"
    return day


def _answer_detail(first: Any, session: Any | None, courts: dict[str, str], tz: str) -> tuple[str, str]:
    if not first:
        return "", ""
    old_s, old_e, new_s, new_e = first["oldStartsAt"], first["oldEndsAt"], first["newStartsAt"], first["newEndsAt"]
    new_place = _place(first, courts, session, True)
    place_changed = bool(new_place) and new_place != _place(first, courts, session, False)
    time_same = bool(old_s and new_s) and old_s == new_s and (old_e or None) == (new_e or None)
    if place_changed and (time_same or not (old_s and new_s)):
        venue = session["place"] if session and session.get("place") and session["place"] != new_place else None
        return "place", f"{new_place} · {venue}" if venue else (new_place or "")
    if new_s:
        return "time", _occurrence(new_s, new_e, tz)
    return "", ""


async def _answer_booking(t: Db, first: Any, family: str) -> tuple[str | None, str | None]:
    if not first or not first["sessionId"]:
        return None, None
    found = await maybe_one(t, repo.FAMILY_BOOKING, [first["sessionId"], family])
    if not found:
        return None, None
    return found["id"], found["sessionId"]
