from __future__ import annotations

from typing import Any

from app.core.db import Db
from app.domains.accounts.types import Actor
from app.domains.bookings.service.move_cards import get_move_cards
from app.domains.todo.service.move_words import CANCEL_NOUN, move_old_text, move_shifts, move_what
from app.shared.names import first_name

PREFIX = "move_request:"


def _change_of(row: dict[str, Any]) -> tuple[str, str] | None:
    if row["kind"] != "move_request" or not str(row["id"]).startswith(PREFIX):
        return None
    change_id, _, player_id = str(row["id"]).removeprefix(PREFIX).partition(":")
    return change_id, player_id


def _ended_line(card: Any, said: str) -> str:
    dates = card["dates"]
    first = dates[0] if dates else None
    time_moves, place_moves = move_shifts(dates)
    noun = CANCEL_NOUN.get(first["kind"], "class") if first else "class"
    stay = move_old_text(first, time_moves, first.get("timezone") or "America/Los_Angeles") if first else ""
    by = card.get("endedBy") or {}
    if card["endReason"] == "cancelled":
        return f"This {noun} was cancelled. Nothing changed."
    if card["endReason"] == "kept" and stay and by.get("name"):
        return f"{'You' if by.get('isYou') else first_name(by['name'])} kept {stay}."
    if card["endReason"] == "declined":
        return f"No one could make the new {move_what(time_moves, place_moves)}. The {noun} stays at {stay}."
    return f"{said}. It stays at {stay}." if stay else f"{said}. It stays as it was."


def _line_now(card: Any, stored: str) -> str:
    said = stored.split(". ", 1)[0].rstrip(".")
    if card["state"] == "open":
        return f"{said}. Waiting for others."
    if card["state"] == "ended":
        return _ended_line(card, said)
    if card["state"] == "replaced":
        return f"{said}. Replaced by a newer request."
    return stored


async def move_rows_now(db: Db, actor: Actor, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    found = {r["id"]: asked for r in rows if (asked := _change_of(r)) is not None}
    if not found:
        return rows
    cards = await get_move_cards(db, [change_id for change_id, _ in found.values()], actor["userId"])
    told = {change_id for change_id, player_id in found.values() if not player_id}
    out: list[dict[str, Any]] = []
    for row in rows:
        change_id, player_id = found.get(row["id"], ("", ""))
        card = cards.get(change_id)
        if card is None or card["kind"] != "class" or not player_id:
            out.append(row)
        elif card["state"] != "ended" or change_id not in told:
            out.append({**row, "outcome": _line_now(card, row["outcome"] or "")})
    return out
