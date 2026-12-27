from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core import text as textmod
from app.core.db import Db
from app.domains.bookings.service.owed import cash_when, due_after_failure
from app.shared.format_money import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import PAY_METHOD_LABELS, TO_PAY_COPY

if TYPE_CHECKING:
    from app.core.clock import Instant
    from app.domains.payments.types import DueInfo, GroupedPayRow, ToPayRow


def pay_how_text(coach: str, method: str | None, failed: bool = False) -> str:
    if failed or method == "card":
        return TO_PAY_COPY["byCard"]
    if method == "cash":
        return textmod.fill(TO_PAY_COPY["cash"], coach=first_name(coach))
    if method and method in PAY_METHOD_LABELS:
        return textmod.fill(TO_PAY_COPY["by"], coach=first_name(coach), method=PAY_METHOD_LABELS[method])
    return textmod.fill(TO_PAY_COPY["plain"], coach=first_name(coach))


def direct_ways(methods: list[str]) -> list[str]:
    return [m for m in ("venmo", "zelle", "cash") if m in methods]


def name_or(ways: list[str]) -> str:
    words = ["cash" if m == "cash" else PAY_METHOD_LABELS[m] for m in ways]
    return "".join(words) if len(words) <= 1 else f"{', '.join(words[:-1])} or {words[-1]}"


def pay_section_title(payable_count: int, total_cents: int, scheduled_cents: int) -> str:
    scheduled_bit = f" · {textmod.fill(TO_PAY_COPY['scheduledMore'], amount=format_money(scheduled_cents))}" if scheduled_cents else ""
    if payable_count:
        return (
            textmod.fill(TO_PAY_COPY["title"], items=f"{payable_count} {'item' if payable_count == 1 else 'items'}", amount=format_money(total_cents))
            + scheduled_bit
        )
    if scheduled_cents:
        return textmod.fill(TO_PAY_COPY["scheduledOnly"], amount=format_money(scheduled_cents))
    return TO_PAY_COPY["nothingNow"]


def _day(at: Instant, time_zone: str) -> str:
    return format_date_time(at, time_zone, {"hour": None, "minute": None})


def due_text(d: DueInfo, amount_cents: int) -> str:
    cash = d["method"] == "cash" and not d["failed"]
    due = due_after_failure(d["startsAt"] if cash else d["dueAt"], d["failedAt"])
    if clock.ms(due) <= clock.ms(clock.business_now()):
        return textmod.fill(TO_PAY_COPY["wasDue"], when=_day(due, d["timeZone"]))
    if cash:
        if d["event"]:
            return textmod.fill(TO_PAY_COPY["bringCashCamp"], amount=format_money(amount_cents), when=_day(d["startsAt"], d["timeZone"]))
        return textmod.fill(TO_PAY_COPY["bringCash"], amount=format_money(amount_cents), when=cash_when(d["startsAt"], d["timeZone"]))
    return textmod.fill(TO_PAY_COPY["payBy"], when=_day(due, d["timeZone"]))


def _due_ms(due: DueInfo) -> int:
    at = due["startsAt"] if due["method"] == "cash" and not due["failed"] else due["dueAt"]
    return clock.ms(due_after_failure(at, due["failedAt"]))


def apply_earlier_due(item: GroupedPayRow, r: ToPayRow) -> None:
    if (
        not r["card"]
        and not r["orCard"]
        and r["due"] is not None
        and item["card"] is None
        and item["orCard"] is None
        and (item["due"] is None or _due_ms(r["due"]) < _due_ms(item["due"]))
    ):
        item["due"] = r["due"]
        item["dueAt"] = r["dueAt"]


async def refund_dues(db: Db, rows: list[ToPayRow]) -> None:
    from app.domains.events.service import events as events_svc
    from app.domains.events.service import refunds as refunds_svc
    from app.domains.events.service import registration_records as records_svc

    events: dict[str, Any] = {}
    for r in rows:
        if not r["registrationId"] or r["due"] is None:
            continue
        reg = await records_svc.get_registration(db, r["registrationId"])
        if reg is None:
            continue
        if reg["eventId"] not in events:
            events[reg["eventId"]] = await events_svc.get_event_row(db, reg["eventId"])
        event = events[reg["eventId"]]
        if event is None:
            continue
        first = await refunds_svc.refund_first_starts_at(db, event, reg)
        if first is None:
            continue
        days, _ = refunds_svc.refund_settings_for(event, reg)
        due = first - timedelta(days=days)
        r["due"] = {**r["due"], "dueAt": due}
        r["dueAt"] = due
