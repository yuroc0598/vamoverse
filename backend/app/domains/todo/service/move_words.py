from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from app.shared import time as time_
from app.shared.wording import TODO_THREAD_COPY

ANSWER_SHEET = "/moves/{change_id}/answers"

DATE_NOUNS = {"lesson": "Private lesson", "group": "Group lesson", "hitting": "Hitting lesson", "camp": "Camp day", "tournament": "Tournament day"}

CANCEL_NOUN = {"lesson": "lesson", "group": "class", "hitting": "session", "camp": "camp day", "tournament": "tournament"}


def move_shifts(dates: list[dict[str, Any]]) -> tuple[bool, bool]:
    time_moves = any("time" in (d.get("changes") or []) for d in dates)
    place_moves = any("place" in (d.get("changes") or []) for d in dates)
    return time_moves, place_moves


def move_what(time_moves: bool, place_moves: bool) -> str:
    if not time_moves:
        return "place"
    return "time and place" if place_moves else "time"


def confirmed_text(card: Mapping[str, Any]) -> str:
    dates = ((card.get("r6") or {}).get("change") or {}).get("dates") or []
    return "Confirmed the new place" if dates and move_what(*move_shifts(dates)) == "place" else TODO_THREAD_COPY["confirmedMove"]


def move_old_text(first: dict[str, Any] | None, time_moves: bool, timezone: str) -> str:
    if not first:
        return ""
    if not time_moves:
        return first["old"].get("place") or ""
    day = time_.format_date_time(first["old"]["startsAt"], timezone, {"hour": None, "minute": None})
    short = time_.format_time(first["old"]["startsAt"], timezone).replace("\u202f", " ").replace(":00 ", " ")
    return f"{day} at {short}"


def move_item(noun: str, self: bool, kid: str) -> str:
    if self:
        return f"a {noun[:1].lower()}{noun[1:]}"
    return f"{kid}’s {noun}"


def move_head(asked: str, item: str, time_moves: bool, place_moves: bool, what: str) -> str:
    if time_moves and not place_moves:
        return f"{asked} asked to move {item}"
    return f"{asked} asked to change the {what} of {item}"


def booking_path(card: dict[str, Any]) -> str:
    for date in card["dates"]:
        for booking in date["bookings"]:
            if booking.get("bookingId"):
                return f"/b/{booking['bookingId']}"
            if booking.get("registrationId"):
                return f"/r/{booking['registrationId']}"
    return ANSWER_SHEET.format(change_id=card["changeId"])
