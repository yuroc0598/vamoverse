from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Literal

from app.domains.payments.service.camp_day_text import camp_days_text, completed_for_text, for_lesson_text
from app.shared.time_base import parse

if TYPE_CHECKING:
    from app.domains.payments.types import CompletedRow


def _days(items: list[CompletedRow], column: Literal["refundDays", "billedDays", "feeDays"]) -> list[datetime]:
    return [parse(day) for item in items for day in item[column] or []]


def _fee_text(billed: list[datetime], fees: list[datetime], lead: CompletedRow) -> str:
    late = sorted(set(fees))
    booked = [day for day in billed if day not in late]
    late_text = f"{camp_days_text(late, lead['timezone'], lead['campStarts'])} {'late fee' if len(fees) == 1 else 'late fees'}"
    return f"{camp_days_text(booked, lead['timezone'], lead['campStarts'])} + {late_text}" if booked else late_text


def completed_camp_text(items: list[CompletedRow], kind: str, zone: str, same_day: int = 1) -> str | None:
    lead = items[0]
    refund = kind in ("refund", "directRefund")
    billed = sorted(set(_days(items, "refundDays" if refund else "billedDays")))
    fees = [] if refund else _days(items, "feeDays")
    if lead["registrationId"] and fees:
        return _fee_text(billed, fees, lead)
    if not lead["purchaseId"] and not lead["registrationId"] and lead["startsAt"]:
        return for_lesson_text(lead["startsAt"], lead["timezone"], lead["at"], zone, same_day)
    return completed_for_text(
        kind="purchase" if lead["purchaseId"] else ("registration" if lead["registrationId"] else "lesson"),
        camp_days=billed,
        starts_at=lead["startsAt"],
        timezone=lead["timezone"],
        at=lead["at"],
        zone=zone,
        refund=refund,
        camp_starts=lead["campStarts"],
    )
