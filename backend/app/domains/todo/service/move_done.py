from __future__ import annotations

from typing import Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.accounts.types import Actor
from app.domains.calendar.types import TodoCardX
from app.domains.todo.repo import todo_completion as repo
from app.domains.todo.service.move_items import (
    CANCEL_NOUN,
    DATE_NOUNS,
    move_head,
    move_item,
    move_now_text,
    move_old_span,
    move_old_text,
    move_shifts,
    move_what,
)
from app.shared.names import first_name


async def move_done_payloads(t: Db, actor: Actor, card: TodoCardX, data: dict[str, Any]) -> list[dict[str, Any]]:
    change = (card.get("r6") or {}).get("change") or {}
    dates = change.get("dates") or []
    first = dates[0] if dates else None
    timezone = first["timezone"] if first else "America/Los_Angeles"
    raw_kinds = {r["id"]: r["kind"] for r in await t.query(repo.SESSION_KINDS, [[d.get("sessionId") for d in dates if d.get("sessionId")]])} if dates else {}
    if first and raw_kinds.get(first.get("sessionId")) == "semi_private":
        noun = "Group lesson"
    else:
        noun = DATE_NOUNS.get(first["kind"], "Lesson") if first else "Lesson"
    cancel_noun = CANCEL_NOUN.get(first["kind"], "lesson") if first else "lesson"
    time_moves, place_moves = move_shifts(dates)
    what = move_what(time_moves, place_moves)
    now = move_now_text(first, time_moves, place_moves, timezone)
    old = move_old_text(first, time_moves, timezone)
    asked = first_name(change.get("askedByName") or "")
    answers = [a for a in data.get("answers", []) if isinstance(a, dict) and a.get("playerId") and a.get("choice")]
    if not answers and isinstance(data.get("bookingId"), str) and isinstance(data.get("choice"), str):
        booked = await maybe_one(t, repo.BOOKING_PLAYER, [data["bookingId"]])
        if booked and booked["playerId"]:
            answers = [{"playerId": booked["playerId"], "choice": data["choice"]}]
    if not answers:
        return []
    people = {r["id"]: r for r in await t.query(repo.ANSWER_PLAYERS, [[a["playerId"] for a in answers]])}
    out = []
    for answer in answers:
        player = people.get(answer["playerId"], {})
        name = player.get("displayName") or next((p["name"] for p in change.get("players", []) if p["playerId"] == answer["playerId"]), "")
        self = player.get("userId") == actor["userId"]
        item = move_item(noun, self, first_name(name))
        head = move_head(asked, item, time_moves, place_moves, what)
        if answer["choice"] == "yes":
            outcome = f"You accepted. The {cancel_noun} is now {now}." if change.get("kind") == "class" else f"You accepted. Now {now}."
        else:
            if change.get("kind") == "class":
                outcome = f"You declined. You’re off this {cancel_noun}." if self else f"You declined. {first_name(name)} is off this {cancel_noun}."
            elif (change.get("ifDeclined") or "keep") == "cancel":
                outcome = f"You declined. The {cancel_noun} is cancelled."
            else:
                outcome = f"You declined. It stays at {old}."
        out.append(
            {
                "item_id": f"{card['id']}:{answer['playerId']}",
                "kind": card["kind"],
                "title": head,
                "context": card["r6"].get("context") or "",
                "detail": card["text"],
                "path": card["path"],
                "at": clock.iso(change.get("answerBy") or clock.now()),
                "outcome": outcome,
            }
        )
    return out


async def move_ask_done_payloads(t: Db, actor: Actor, card: TodoCardX, data: dict[str, Any]) -> list[dict[str, Any]]:
    change = (card.get("r6") or {}).get("change") or {}
    dates = change.get("dates") or []
    first = dates[0] if dates else None
    timezone = first["timezone"] if first else "America/Los_Angeles"
    noun = DATE_NOUNS.get(first["kind"], "Lesson") if first else "Lesson"
    cancel_noun = CANCEL_NOUN.get(first["kind"], "lesson") if first else "lesson"
    time_moves, place_moves = move_shifts(dates)
    what = move_what(time_moves, place_moves)
    now = move_now_text(first, time_moves, place_moves, timezone)
    old = move_old_text(first, time_moves, timezone)
    asked = first_name(change.get("askedByName") or "")
    players = change.get("players") or []
    kid = first_name(players[0].get("name") or "") if players else ""
    item = move_item(noun, not kid or kid == asked, kid)
    head = move_head(asked, item, time_moves, place_moves, what)
    if data.get("choice") == "yes":
        outcome = f"You accepted. Now {now}."
    elif (change.get("ifDeclined") or "keep") == "cancel":
        outcome = f"You declined. The {cancel_noun} is cancelled."
    else:
        outcome = f"You declined. It stays at {old}."
    from app.domains.todo.service.move_endings import write_move_decline_asker

    mine = [
        {
            "item_id": card["id"],
            "kind": card["kind"],
            "title": head,
            "context": card["r6"].get("context") or "",
            "detail": card["text"],
            "path": card["path"],
            "at": clock.iso(change.get("answerBy") or clock.now()),
            "outcome": outcome,
        }
    ]
    await write_move_decline_asker(t, actor, card, data.get("choice"))
    return mine


def cant_make_it_outcome(data: dict[str, Any], card: TodoCardX) -> str | None:
    change = (card.get("r6") or {}).get("change") or {}
    if not isinstance(data.get("changeId"), str) or change.get("changeId") != data["changeId"]:
        return None
    dates = change.get("dates") or []
    first = dates[0] if dates else None
    if not first:
        return None
    coach = first_name((card.get("person") or {}).get("name") or "") or "your coach"
    old = move_old_span(first, first.get("timezone") or "America/Los_Angeles")
    noun = CANCEL_NOUN.get(first.get("kind"), "class")
    return f"You cancelled. {coach} moved this {noun} from {old}."
