from __future__ import annotations

from typing import Any

from app.core import clock
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.domains.accounts.types import Actor
from app.domains.bookings.repo import move_requests as moves_repo
from app.domains.bookings.repo.lesson_requests import PROVIDER_USER_ID
from app.domains.bookings.repo.requests import USER_NAME
from app.domains.calendar.types import TodoCardX
from app.domains.todo.repo import todo_completion as completion_repo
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
from app.shared.names import first_name


async def _ended_parties(t: Db, change_id: str) -> tuple[dict[str, Any] | None, list[tuple[str, bool]], list[dict[str, Any]]]:
    change = await maybe_one(t, moves_repo.GET_CHANGE, [change_id])
    if change is None:
        return None, [], []
    answers = await t.query(moves_repo.ANSWERS_OF, [change_id])
    provider = await maybe_one(t, PROVIDER_USER_ID, [change["providerId"]])
    coach_uid = provider["userId"] if provider else None
    parties = [(change["askedByUserId"], change["askedByUserId"] == coach_uid)]
    seen = {change["askedByUserId"]}
    candidates = ([coach_uid] if coach_uid else []) + [a["familyUserId"] for a in answers if a["familyUserId"]]
    for uid in candidates:
        if uid not in seen:
            seen.add(uid)
            parties.append((uid, uid == coach_uid))
    return change, parties, answers


def _stay_of(card: Any) -> str:
    dates = card.get("dates") or []
    first = dates[0] if dates else None
    if not first:
        return ""
    time_moves, _ = move_shifts(dates)
    return move_old_text(first, time_moves, first.get("timezone") or "America/Los_Angeles")


def stays_outcome(stay: str) -> str:
    return f"You accepted. It stays at {stay}." if stay else "You accepted. It stays as it was."


async def write_move_ended(t: Db, change_id: str, end_reason: str, ended_by_user_id: str | None, load_cards: Any) -> None:
    change, parties, answers = await _ended_parties(t, change_id)
    if change is None:
        return
    answered: set[str] = set()
    accepted: dict[str, list[str]] = {}
    for answer in answers:
        uid = answer.get("familyUserId")
        if not uid or (answer.get("answer") or "pending") in ("pending", "told"):
            continue
        answered.add(uid)
        if answer.get("answer") == "yes" and answer.get("playerId"):
            accepted.setdefault(uid, []).append(answer["playerId"])
    ender = ""
    if ended_by_user_id is not None:
        found = await maybe_one(t, USER_NAME, [ended_by_user_id])
        ender = first_name((found or {}).get("name") or "")
    for uid, is_coach in parties:
        cards = await load_cards(t, [change_id], uid)
        card = cards.get(change_id)
        if card is None:
            continue
        dates = card.get("dates") or []
        first = dates[0] if dates else None
        timezone = first["timezone"] if first else "America/Los_Angeles"
        time_moves, place_moves = move_shifts(dates)
        what = move_what(time_moves, place_moves)
        asked = first_name(card.get("askedByName") or "")
        stay = _stay_of(card)
        if end_reason == "kept":
            outcome = f"You kept {stay}." if uid == ended_by_user_id else f"{ender} kept {stay}."
        elif end_reason == "expired":
            outcome = f"No answer in time. It stays at {stay}." if stay else "No answer in time. It stays as it was."
        else:
            noun = CANCEL_NOUN.get(dates[0].get("kind") if dates else "", "lesson")
            outcome = f"This {noun} was cancelled. Nothing changed."
        row = {
            "item_id": f"move_ask:{change_id}" if is_coach else f"move_request:{change_id}",
            "kind": "move_ask" if is_coach else "move_request",
            "title": first["title"] if first else "Lesson",
            "context": time_.format_date_time(first["new"]["startsAt"], timezone) if first else "",
            "detail": f"{asked} asks to change {what}.",
            "path": booking_path(card) if is_coach else ANSWER_SHEET.format(change_id=change_id),
            "at": clock.iso(clock.now()),
            "outcome": outcome,
        }
        if end_reason == "expired" and not is_coach and uid in answered:
            rows = [{**row, "item_id": f"move_request:{change_id}:{player_id}", "outcome": stays_outcome(stay)} for player_id in accepted.get(uid, [])]
            if rows:
                await t.query(completion_repo.RECORD_COMPLETION, [uid, codec.text(rows), "moves.expired"])
            continue
        await t.query(completion_repo.RECORD_COMPLETION, [uid, codec.text([row]), f"moves.{end_reason}"])


async def write_move_decline_asker(t: Db, actor: Actor, card: TodoCardX, choice: str | None) -> None:
    change = (card.get("r6") or {}).get("change") or {}
    if choice != "no" or change.get("kind") == "class" or change.get("askedBy") != "player":
        return
    change_id = card["id"].split("move_ask:", 1)[1] if card["id"].startswith("move_ask:") else None
    if change_id is None:
        return
    row = await maybe_one(t, moves_repo.GET_CHANGE, [change_id])
    if row is None:
        return
    dates = change.get("dates") or []
    first = dates[0] if dates else None
    timezone = first["timezone"] if first else "America/Los_Angeles"
    time_moves, place_moves = move_shifts(dates)
    old = move_old_text(first, time_moves, timezone)
    actor_name = first_name(actor.get("displayName") or "")
    players = change.get("players") or []
    kid = first_name(players[0].get("name") or "") if players else ""
    noun = DATE_NOUNS.get(first["kind"], "Lesson") if first else "Lesson"
    item = move_item(noun, not kid or kid == actor_name, kid)
    asked = first_name(change.get("askedByName") or "")
    head = move_head(asked, item, time_moves, place_moves, move_what(time_moves, place_moves))
    line = {
        "item_id": f"move_request:{change_id}",
        "kind": "move_request",
        "title": head,
        "context": card["r6"].get("context") or "",
        "detail": card["text"],
        "path": ANSWER_SHEET.format(change_id=change_id),
        "at": clock.iso(change.get("answerBy") or clock.now()),
        "outcome": f"{actor_name} declined. It stays at {old}.",
    }
    await t.query(completion_repo.RECORD_COMPLETION, [row["askedByUserId"], codec.text([line]), "moves.coachAnswer"])
