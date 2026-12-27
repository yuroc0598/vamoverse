from __future__ import annotations

from app.core import text as textlib
from app.core.log import logger
from app.domains.accounts.copy import DELETE_COPY
from app.domains.calendar_sync.service import forget as forget_calendar_sync
from app.shared.format_money import format_money
from app.shared.names import first_name
from app.shared.time_display import format_date_time


async def forget_calendars(user_id: str) -> None:
    try:
        await forget_calendar_sync(user_id)
    except Exception as error:
        logger.error("account.delete calendar forget failed", {"error": error})


_PAID_STATES = {"paid", "paid_external", "credit", "waived", "none", "refunded"}

_KIND_LABELS = {
    "private": DELETE_COPY["kindPrivate"],
    "semi_private": DELETE_COPY["kindSemiPrivate"],
    "group": DELETE_COPY["kindGroup"],
    "hitting": DELETE_COPY["kindHitting"],
}


def reported(row: dict) -> bool:
    return bool(row["sentMethod"] and row["sentAt"] and row["paymentStatus"] not in _PAID_STATES)


def settle_detail(row: dict, mine: bool) -> str | None:
    if reported(row):
        return textlib.fill(
            DELETE_COPY["settleReportedMine"] if mine else DELETE_COPY["settleReportedTheirs"],
            amount=format_money(row["sentCents"] or row["dueCents"] or row["amountCents"]),
            name=first_name(row["coachName"]) if mine else "",
        )
    if row["paymentStatus"] in ("due", "failed"):
        return textlib.fill(DELETE_COPY["settleDue"], amount=format_money(row["dueCents"] or row["amountCents"]))
    if row["paymentStatus"] == "charging":
        return textlib.fill(DELETE_COPY["settleCharging"], amount=format_money(row["amountCents"]))
    if row["paymentStatus"] == "disputed":
        return textlib.fill(DELETE_COPY["settleDue"], amount=format_money(row["dueCents"] or row["amountCents"]))
    return None


def booking_title(row: dict, mine: bool) -> str:
    kind = _KIND_LABELS.get(row["kind"], row["title"])
    if mine:
        item = f"{first_name(row['playerName'])}’s {kind}" if row["junior"] else kind
        return f"{first_name(row['coachName'])} · {item}"
    return f"{first_name(row['playerName'])} · {kind}"


def cancel_booking_title(row: dict) -> str:
    day = format_date_time(row["startsAt"], row["timezone"], {"weekday": "short", "month": "short", "day": "numeric", "hour": None, "minute": None})
    if row["kind"] in ("group", "semi_private"):
        return f"{day} · {row['title']}"
    return f"{day} · {str(_KIND_LABELS.get(row['kind'], row['title'])).capitalize()}"


def cancel_booking_detail(row: dict) -> str:
    return first_name(row["playerName"]) if row["junior"] else ""


def cancel_group_title(rows: list[dict]) -> str:
    return cancel_booking_title(rows[0])


def cancel_group_detail(rows: list[dict]) -> str:
    return f"{len(rows)} player" if len(rows) == 1 else f"{len(rows)} players"


def reg_title(row: dict, mine: bool) -> str:
    if mine:
        item = f"{first_name(row['playerName'])}’s {row['title']}" if row["junior"] else row["title"]
        return f"{first_name(row['coachName'])} · {item}"
    return f"{first_name(row['playerName'])} · {row['title']}"


def cancel_reg_title(row: dict) -> str:
    if not row["startsAt"]:
        return str(row["title"])
    day = format_date_time(row["startsAt"], row["timezone"], {"weekday": "short", "month": "short", "day": "numeric", "hour": None, "minute": None})
    return f"{day} · {row['title']}"
