from __future__ import annotations

from datetime import datetime

from app.core.text import fill
from app.shared.format_groups import name_list
from app.shared.format_money import format_money
from app.shared.time import format_date_time
from app.shared.wording import MONEY_COPY, PAY_COPY, STUDENT_COPY, THREAD_COPY, TOLD_COPY


def not_paid_amount(cents: int) -> str:
    return MONEY_COPY["notPaidAmount"].replace("{amount}", format_money(cents))


def mark_paid_confirm(name: str, cents: int, what: str | None = None) -> str:
    if what:
        return fill(PAY_COPY["markPaidConfirmFor"], what=what, name=name, amount=format_money(cents))
    return fill(PAY_COPY["markPaidConfirm"], name=name, amount=format_money(cents))


def lesson_what(title: str, starts_at: datetime | str, time_zone: str) -> str:
    return title + " on " + format_date_time(starts_at, time_zone, {"hour": None, "minute": None})


def student_coming_up_title(count: int, cents: int) -> str:
    lessons = str(count) + " " + ("lesson" if count == 1 else "lessons")
    if cents > 0:
        return fill(STUDENT_COPY["comingUpUnpaid"], lessons=lessons, amount=format_money(cents))
    return fill(STUDENT_COPY["comingUp"], lessons=lessons)


def coming_up_title(count: int, cents: int) -> str:
    lessons = str(count) + " " + ("lesson" if count == 1 else "lessons")
    return fill(MONEY_COPY["comingUp"], lessons=lessons, amount=format_money(cents))


def not_paid_title(cents: int) -> str:
    return MONEY_COPY["notPaidTitle"].replace("{amount}", format_money(cents))


def not_paid_todo(players: int, cents: int) -> str:
    base = MONEY_COPY["notPaidTodoOne"] if players == 1 else MONEY_COPY["notPaidTodoMany"]
    return fill(base, count=players, amount=format_money(cents))


def _count_text(forms: str, n: int) -> str:
    parts = forms.split("|")
    one = parts[0]
    many = parts[1] if len(parts) > 1 else parts[0]
    return (one if n == 1 else many).replace("{n}", str(n))


def upcoming_text(c: dict[str, int]) -> str:
    parts: list[str] = []
    if c.get("lessons"):
        parts.append(_count_text(STUDENT_COPY["lessons"], c["lessons"]))
    if c.get("camps"):
        parts.append(_count_text(STUDENT_COPY["camps"], c["camps"]))
    if c.get("tournaments"):
        parts.append(_count_text(STUDENT_COPY["tournaments"], c["tournaments"]))
    return " · ".join(parts) if parts else STUDENT_COPY["nothingBooked"]


def told_who(names: list[str]) -> dict[str, str]:
    who = TOLD_COPY["families"].replace("{n}", str(len(names))) if len(names) > 2 else name_list(names)
    return {"who": who, "was": "was" if len(names) == 1 else "were"}


def thread_details_label(event_id: str | None) -> str:
    return THREAD_COPY["eventDetails"] if event_id else THREAD_COPY["lessonDetails"]
