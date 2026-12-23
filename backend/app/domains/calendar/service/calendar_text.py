import re
from collections.abc import Sequence
from datetime import datetime
from typing import Any, Literal

from app.core import clock, numbers, text
from app.domains.calendar.types import EventDates, OfferingRow, TimePart, WeekSummary
from app.domains.schedule.service.series_notice import clock_text, days_text
from app.shared import time as time_
from app.shared.events_format import event_date_range
from app.shared.types import CalendarKind
from app.shared.wording import COACH_CALENDAR_COPY, WEEKDAY_LABELS

_MONTH = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def compact_range(start_time: str, duration_minutes: int) -> str:
    h, m = (int(v) for v in start_time.split(":")[:2])
    end = (h * 60 + m + duration_minutes) % 1440
    start = h * 60 + m

    def part(minutes: int) -> str:
        return f"{minutes // 60 % 12 or 12}{f':{minutes % 60:02d}' if minutes % 60 else ''}"

    def meridiem(minutes: int) -> str:
        return "AM" if minutes < 720 else "PM"

    if meridiem(start) == meridiem(end):
        return f"{part(start)}–{part(end)} {meridiem(end)}"
    return f"{part(start)} {meridiem(start)}–{part(end)} {meridiem(end)}"


def time_range_text(starts_at: datetime, ends_at: datetime, time_zone: str) -> str:
    a = time_.format_time(starts_at, time_zone).replace(" ", " ")
    b = time_.format_time(ends_at, time_zone).replace(" ", " ")
    m = re.search(r"\A(.*) ([AP]M)\Z", a)
    if m and b.endswith(m.group(2)):
        return f"{m.group(1)} – {b}"
    return f"{a} – {b}"


def day_label(date: str, time_zone: str) -> str:
    return time_.format_date_time(time_.zoned_to_utc(date, "12:00", time_zone), time_zone, {"hour": None, "minute": None})


def week_range_text(start: str, end: str) -> str:
    a_m = int(start.split("-")[1])
    a_d = int(start.split("-")[2])
    b_m = int(end.split("-")[1])
    b_d = int(end.split("-")[2])
    if a_m == b_m:
        return f"{_MONTH[a_m - 1]} {a_d} – {b_d}"
    return f"{_MONTH[a_m - 1]} {a_d} – {_MONTH[b_m - 1]} {b_d}"


def hours_text(ms: int) -> str | None:
    if ms <= 0:
        return None
    quarters = max(1, numbers.round_half_up(ms / 3_600_000 * 4))
    hours = quarters // 4
    minutes = (quarters % 4) * 15
    if not minutes:
        return f"{hours} h on court"
    return f"{f'{hours} h ' if hours else ''}{minutes} min on court"


def covered_ms(ranges: Sequence[Any]) -> int:
    sorted_ranges = sorted(((clock.ms(r["startsAt"]), clock.ms(r["endsAt"])) for r in ranges), key=lambda x: x[0])
    total = 0
    cur_start = float("-inf")
    cur_end = float("-inf")
    for a, b in sorted_ranges:
        if b <= a:
            continue
        if a > cur_end:
            if cur_end > cur_start:
                total += cur_end - cur_start
            cur_start = a
            cur_end = b
        else:
            cur_end = max(cur_end, b)
    if cur_end > cur_start:
        total += cur_end - cur_start
    return int(total)


def kind_of(k: Literal["private", "semi_private", "group", "hitting"]) -> CalendarKind:
    return "group_lesson" if k == "group" else "hitting" if k == "hitting" else "lesson"


def not_paid_text(names: set[str] | None) -> str | None:
    if not names:
        return None
    return f"{len(names)} {'hasn’t' if len(names) == 1 else 'haven’t'} paid"


def day_title(date: str, today: str, time_zone: str) -> str:
    label = day_label(date, time_zone)
    if date == today:
        return text.fill(COACH_CALENDAR_COPY["today"], date=label)
    if date == time_.add_days(today, 1):
        return text.fill(COACH_CALENDAR_COPY["tomorrow"], date=label)
    return label


def week_start_of(date: str, week_start: int) -> str:
    return time_.add_days(date, -((time_.weekday_of(date) - week_start + 7) % 7))


def kind_counts(entries: Sequence[Any]) -> str | None:
    def n(k: str) -> int:
        return sum(1 for e in entries if e["item"]["kind"] == k)

    parts = [
        plural(n("lesson"), "lesson", "lessons") if n("lesson") else None,
        plural(n("group_lesson"), "group lesson", "group lessons") if n("group_lesson") else None,
        plural(n("hitting"), "paid hitting session", "paid hitting sessions") if n("hitting") else None,
    ]
    return " · ".join(p for p in parts if p) or None


def not_booked_text(entries: Sequence[Any], now: int) -> str | None:
    ahead = [e for e in entries if e["offeringKind"] and not e["counted"] and not e["item"]["cancelled"] and clock.ms(e["item"]["startsAt"]) > now]
    with_sign_ups = {e["eventId"] for e in entries if e["eventId"] and e["counted"]}
    empty_events = list(
        dict.fromkeys(
            e["eventTitle"]
            for e in entries
            if e["eventId"] and e["eventId"] not in with_sign_ups and not e["item"]["cancelled"] and clock.ms(e["item"]["endsAt"]) > now
        )
    )
    open_rows = [e for e in ahead if not e["pending"]]
    slots = sum(1 for e in open_rows if e["slots"])
    pending = len(ahead) - len(open_rows)
    parts = [
        kind_counts([e for e in open_rows if not e["slots"]]),
        plural(slots, "open time", "open times") if slots else None,
        f"{pending} {COACH_CALENDAR_COPY['notConfirmed']}" if pending else None,
        *(text.fill(COACH_CALENDAR_COPY["noSignUps"], title=title) for title in empty_events),
    ]
    joined = " · ".join(p for p in parts if p)
    return text.fill(COACH_CALENDAR_COPY["notBookedYet"], counts=joined) if joined else None


def week_summary(entries: Sequence[Any], now: int) -> WeekSummary:
    counted = [e for e in entries if e["counted"]]
    not_booked = not_booked_text(entries, now)
    ahead = [e for e in entries if e["offeringKind"] and not e["counted"] and not e["item"]["cancelled"] and clock.ms(e["item"]["startsAt"]) > now]
    open_times = sum(1 for e in ahead if not e["pending"] and e["slots"]) or None
    not_confirmed = sum(1 for e in ahead if e["pending"]) or None
    if not counted:
        return {
            "hours": None,
            "counts": None,
            "notBooked": not_booked,
            "openTimes": open_times,
            "notConfirmed": not_confirmed,
            "events": None,
            "emptyText": None if not_booked else COACH_CALENDAR_COPY["nothingBooked"],
        }
    by_event: dict[str, EventDates] = {}
    for e in counted:
        if e["eventId"]:
            by_event[e["eventId"]] = {"title": e["eventTitle"], "dates": []}
    for e in entries:
        if e["eventId"] and e["eventId"] in by_event and not e["item"]["cancelled"]:
            by_event[e["eventId"]]["dates"].append(e["date"])
    events = " · ".join(f"{v['title']} · {event_date_range(min(v['dates']), max(v['dates']))}" if v["dates"] else v["title"] for v in by_event.values())
    return {
        "hours": hours_text(covered_ms([e["item"] for e in counted])),
        "counts": kind_counts(counted),
        "notBooked": not_booked,
        "openTimes": open_times,
        "notConfirmed": not_confirmed,
        "events": events or None,
        "emptyText": None,
    }


TAB_KINDS: dict[str, tuple[str, ...]] = {"lessons": ("private", "semi_private", "group"), "hitting": ("hitting",)}

WEEKDAY_NAMES = ("Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays")


def weekdays_text(days: list[int]) -> str:
    if len(days) == 1:
        return WEEKDAY_NAMES[days[0]]
    if len(days) == 7:
        return "Every day"
    return ", ".join(WEEKDAY_LABELS[d] for d in days)


def series_text(o: OfferingRow) -> str:
    days = days_text(o["repeatWeekdays"] or [], False)
    if o["everyWeeks"] == 2:
        every = f"Every other {days}"
    elif o["everyWeeks"] > 2:
        every = f"Every {o['everyWeeks']} weeks on {days}"
    else:
        every = f"Every {days}"
    span = COACH_CALENDAR_COPY["noEndDate"] if not o["endDate"] else (plural(o["weeksLeft"], "week", "weeks") if o["weeksLeft"] else None)
    return " · ".join(p for p in [f"{every} {clock_text(o['startTime'])}", o["students"], span] if p)


def start_year_of(civil_start: str) -> int | None:
    return int(civil_start[:4]) if re.match(r"\A\d{4}-\d{2}-\d{2}", civil_start) else None


def lesson_type_of(kind: Literal["private", "semi_private", "group", "hitting"]) -> Literal["private", "group"] | None:
    return "private" if kind == "private" else "group" if kind in ("semi_private", "group") else None


def valid_time_zone(tz: str | None) -> str | None:
    if not tz:
        return None
    return tz if time_.is_valid_time_zone(tz) else None


def zone_name(tz: str) -> str:
    return time_.long_generic_name(tz)


def short_clock(at: datetime, tz: str) -> str:
    return time_.format_time(at, tz).replace(" ", " ").replace(":00 ", " ")


def offering_kind(k: str) -> Literal["lesson", "group", "hitting"]:
    return "group" if k == "group" else "hitting" if k == "hitting" else "lesson"


def short_range(starts_at: datetime, ends_at: datetime, tz: str) -> str:
    def part(t: str) -> TimePart:
        h, m = (int(v) for v in t.split(":"))
        return {"h": h % 12 or 12, "min": f":{m:02d}" if m else "", "ap": "AM" if h < 12 else "PM"}

    a = part(time_.zoned_parts(starts_at, tz)["time"])
    b = part(time_.zoned_parts(ends_at, tz)["time"])
    if a["ap"] == b["ap"]:
        return f"{a['h']}{a['min']}–{b['h']}{b['min']} {b['ap']}"
    return f"{a['h']}{a['min']} {a['ap']}–{b['h']}{b['min']} {b['ap']}"


def series_range(start_date: str, end_date: str, range_text: str) -> str:
    s_y, s_m, s_d = (int(v) for v in start_date.split("-"))
    e_y, e_m, e_d = (int(v) for v in end_date.split("-"))
    if not (e_y == s_y + 1 and s_m == 12 and e_m == 1):
        return range_text
    return f"{_MONTH[s_m - 1]} {s_d} – {_MONTH[e_m - 1]} {e_d}"
