from __future__ import annotations

import re
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

from app.core import text as core_text
from app.core.errors import AppError
from app.shared.format_money import format_money
from app.shared.time_display import format_date_time

if TYPE_CHECKING:
    from app.api.inside import OwnApi

_LABEL_SPLIT = re.compile(r"[.:—]")


def _label(api: OwnApi, operation: str) -> str:
    known = api.operation(operation)
    return core_text.trim(_LABEL_SPLIT.split(known.summary if known else operation, maxsplit=1)[0])


def _what_and_when(session: Any) -> str:
    return f"{session['title']}, {format_date_time(session['startsAt'], session['timezone'])}"


async def _named(api: OwnApi, key: str, value: str) -> str | None:
    if key == "sessionId":
        return _what_and_when((await api.run("getSession", {"sessionId": value}))["session"])
    if key == "bookingId":
        booking = await api.run("getBooking", {"bookingId": value})
        return f"{booking['playerName']} · {_what_and_when(booking['session'])}"
    if key == "offeringId":
        return (await api.run("getOffering", {"offeringId": value}))["title"]
    if key == "playerId":
        family = (await api.run("listPlayers", {}))["items"]
        name = next((player["displayName"] for player in family if player["id"] == value), None)
        return name or (await api.run("getClient", {"playerId": value}))["playerName"]
    return None


def _show(value: Any) -> str:
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, float):
        return core_text.shown(value)
    if isinstance(value, list):
        return ",".join(_show(item) for item in value)
    if isinstance(value, dict):
        return "[object Object]"
    return str(value)


def _body_label(v: Any) -> str:
    s = _show(v)
    return f"“{core_text.cut(s, 0, 120)}{'…' if core_text.length(s) > 120 else ''}”"


_FIELD_LABELS: dict[str, Callable[[Any], str | None]] = {
    "date": lambda v: f"on {_show(v)}",
    "startTime": lambda v: f"at {_show(v)}",
    "durationMinutes": lambda v: f"{_show(v)} min",
    "capacity": lambda v: f"{_show(v)} spots",
    "priceCents": lambda v: format_money(v) if isinstance(v, int) and not isinstance(v, bool) else None,
    "reason": lambda v: f"reason: {_show(v)}",
    "body": _body_label,
    "allFuture": lambda v: "every future session" if v else None,
    "allInSeries": lambda v: "every session in the series" if v else None,
    "outcome": lambda v: _show(v).replace("_", "-", 1),
    "waiveFee": lambda v: "fee waived" if v else None,
    "title": lambda v: f"“{_show(v)}”",
}


async def describe_action(api: OwnApi, operation: str, data: dict[str, Any]) -> str:
    details: list[str] = []
    for key, value in data.items():
        if value is None or value == "":
            continue
        if key.endswith("Id"):
            try:
                name = await _named(api, key, value)
            except AppError:
                name = None
            details.append(name or f"{key} not found")
        elif key in _FIELD_LABELS and (labeled := _FIELD_LABELS[key](value)):
            details.append(labeled)
    return f"{_label(api, operation)}: {' · '.join(details)}" if details else _label(api, operation)
