from __future__ import annotations

from datetime import datetime

from app.core import clock
from app.core.errors import AppError, fail
from app.shared.format_groups import name_list
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import PAYMENT_REMINDER_COPY


def manual_reminder_open(last_manual_at: datetime | str | None) -> bool:
    return last_manual_at is None


def already_reminded(names: list[str]) -> AppError:
    who = name_list([first_name(n) for n in names if n]) or "the family"
    return fail.conflict(f"You already reminded {who} about this payment.", {"reason": "already_reminded"})


def reminded_line(at: datetime | str | None, time_zone: str, now: datetime | None = None) -> str | None:
    if not at:
        return None
    if now is None:
        now = clock.now()
    sent = at if isinstance(at, datetime) else datetime.fromisoformat(at)
    if clock.ms(now) - clock.ms(sent) < 3_600_000:
        return PAYMENT_REMINDER_COPY["remindedNow"]
    return PAYMENT_REMINDER_COPY["remindedOn"].replace("{when}", format_date_time(at, time_zone, {"weekday": None, "hour": None, "minute": None}))
