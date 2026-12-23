from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from app.core import clock, text

if TYPE_CHECKING:
    from app.domains.bookings.types import CalendarEntry
    from app.domains.events.types import EventDayView
    from app.domains.notifications.types import EventIcs, SessionIcs

CONTROL = re.compile(r"[\x00-\x1f\x7f]")
SEPARATOR = re.compile(r"[,;]")


def _as_datetime(value: datetime | str) -> datetime:
    if isinstance(value, datetime):
        return value
    text_value = str(value)
    return datetime.fromisoformat(text_value.replace("Z", "+00:00") if text_value.endswith("Z") else text_value)


def _stamp(date: datetime | str) -> str:
    at = _as_datetime(date)
    if at.tzinfo is None:
        at = at.replace(tzinfo=UTC)
    return at.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")


def ics_text(value: str) -> str:
    out = value.replace("\\", "\\\\")
    out = re.sub(r"\r\n|\r|\n", r"\\n", out)
    out = CONTROL.sub("", out)
    return SEPARATOR.sub(r"\\\g<0>", out)


def _fold(line: str) -> str:
    size = text.length(line)
    return "\r\n".join(((" " if i else "") + text.cut(line, i, i + 73)) for i in range(0, size, 73))


def _session_event(session: SessionIcs, uid: str, url: str, cancelled: bool = False) -> list[str]:
    location = ", ".join(part for part in (session.get("locationName"), session.get("locationAddress")) if part)
    description = "\n".join(part for part in (session.get("locationNote"), session.get("note"), f"Manage: {url}") if part)
    title = session["title"]
    provider = session["providerName"]
    lines = [
        "BEGIN:VEVENT",
        f"UID:{uid}@vamoverse.app",
        f"DTSTAMP:{_stamp(clock.now())}",
        f"DTSTART:{_stamp(session['startsAt'])}",
        f"DTEND:{_stamp(session['endsAt'])}",
        f"SUMMARY:{ics_text(title + ' · ' + provider)}",
        f"LOCATION:{ics_text(location)}" if location else None,
        f"DESCRIPTION:{ics_text(description)}",
        f"URL:{url}",
        f"STATUS:{'CANCELLED' if cancelled else 'CONFIRMED'}",
        "BEGIN:VALARM",
        "TRIGGER:-PT1H",
        "ACTION:DISPLAY",
        f"DESCRIPTION:{ics_text(title)}",
        "END:VALARM",
        "END:VEVENT",
    ]
    return [line for line in lines if line]


def sessions_invite(items: list[CalendarEntry], cancelled: bool = False) -> str:
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Vamoverse//Sessions//EN", "CALSCALE:GREGORIAN", f"METHOD:{'CANCEL' if cancelled else 'PUBLISH'}"]
    for item in items:
        lines.extend(_session_event(item["session"], item["uid"], item["url"], cancelled))
    return "\r\n".join(_fold(line) for line in [*lines, "END:VCALENDAR"]) + "\r\n"


def event_invite(e: EventIcs, days: list[EventDayView], *, uid: str, cancelled: bool | None = None) -> str:
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Vamoverse//Events//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"]
    for d in days:
        gone = bool(cancelled) or d.get("status") == "cancelled"
        summary = ("Cancelled: " if gone else "") + e["title"] + " · " + e["organizer"]
        manage = "Manage: " + e["url"]
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:{uid}-{d['id']}@vamoverse.app",
                f"DTSTAMP:{_stamp(clock.now())}",
                f"DTSTART:{_stamp(d['startsAt'])}",
                f"DTEND:{_stamp(d['endsAt'])}",
                f"SUMMARY:{ics_text(summary)}",
            ]
        )
        location = e.get("location")
        if location:
            lines.append(f"LOCATION:{ics_text(location)}")
        lines.extend(
            [
                f"DESCRIPTION:{ics_text(manage)}",
                f"URL:{e['url']}",
                f"STATUS:{'CANCELLED' if gone else 'CONFIRMED'}",
                "END:VEVENT",
            ]
        )
    lines.append("END:VCALENDAR")
    return "\r\n".join(_fold(line) for line in lines) + "\r\n"
