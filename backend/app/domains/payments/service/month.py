from __future__ import annotations

import re
from datetime import datetime
from typing import TYPE_CHECKING, Literal

from app.core import numbers
from app.core.db import Db, maybe_one
from app.core.errors import AppError
from app.core.text import count_text, fill
from app.domains.bookings.service.owed import who_text
from app.domains.coaches.service.profile import require_provider
from app.domains.payments.repo.month import (
    EVENT_DAYS_COUNT_SQL,
    FIRST_MONEY_SQL,
    MONEY_ROWS_SQL,
    RECEIPT_TARGETS_SQL,
    SESSIONS_COUNT_SQL,
)
from app.domains.payments.service.paid_fix import paid_fixes
from app.domains.payments.service.plans import fee_label
from app.domains.payments.types import MoneyMonth, MonthCsv
from app.shared.format import format_money
from app.shared.time import add_days, format_date_time, zoned_parts, zoned_to_utc
from app.shared.wording import (
    MONEY_LINE_LABELS,
    MONEY_ROW_COPY,
    PAY_METHOD_LABELS,
    PAYMENT_PURPOSE_LABELS,
)

if TYPE_CHECKING:
    from app.domains.payments.types import MoneyRow, MoneyTotals

MONTH_PATTERN = re.compile(r"\A\d{4}-(0[1-9]|1[0-2])\Z", re.ASCII)

_CELL_LEAD = re.compile(r"[=+\-@\t\r]")
_CELL_QUOTE = re.compile(r"[,\"\n\r]")

_TYPE_LABELS = {
    "payment": "Payment",
    "refund": "Refund",
    "dispute": "Dispute",
    "paid_outside": "Paid by cash, Venmo or Zelle",
    "sent_back": "Sent back by cash, Venmo or Zelle",
}


def _next_month(month: str) -> str:
    year, mon = (int(x) for x in month.split("-"))
    return f"{year + 1}-01" if mon == 12 else f"{year}-{mon + 1:02d}"


def _month_range(month: str, time_zone: str) -> dict[str, datetime]:
    return {"from": zoned_to_utc(f"{month}-01", "00:00", time_zone), "to": zoned_to_utc(f"{_next_month(month)}-01", "00:00", time_zone)}


def _row_detail(kind: str, amount_cents: int, fee_cents: int, method: str | None) -> str | None:
    how = PAY_METHOD_LABELS[method] if method and method in PAY_METHOD_LABELS else None
    if kind == "refund":
        total = -(amount_cents + fee_cents)
        if fee_cents:
            return fill(MONEY_ROW_COPY["refundedWithFee"], amount=format_money(total), fee=format_money(-fee_cents))
        return fill(MONEY_ROW_COPY["refunded"], amount=format_money(total))
    if kind == "dispute":
        return MONEY_ROW_COPY["disputed"]
    if kind == "paid_outside":
        return fill(MONEY_ROW_COPY["markedPaidBy"], method=how) if how else MONEY_ROW_COPY["markedPaid"]
    if kind == "sent_back":
        return fill(MONEY_ROW_COPY["sentBackBy"], method=how) if how else MONEY_ROW_COPY["sentBack"]
    return None


def _not_recorded(row: MoneyRow) -> bool:
    return row["type"] == "paid_outside" and row["amountCents"] == 0 and row["purpose"] == "pack"


async def money_rows(db: Db, provider_id: str, tz: str, from_: datetime, to: datetime) -> list[MoneyRow]:
    raw = await db.query(MONEY_ROWS_SQL, [provider_id, from_, to])
    receipt_ids = [r["paymentId"] for r in raw if r["type"] == "paid_outside" and r["paymentId"]]
    targets = await db.query(RECEIPT_TARGETS_SQL, [receipt_ids]) if receipt_ids else []
    by_receipt = {t["id"]: t for t in targets}
    fixes = await paid_fixes(
        db,
        booking_ids=[t["bookingId"] for t in targets if t["bookingId"]],
        registration_ids=[t["registrationId"] for t in targets if t["registrationId"]],
    )
    out: list[MoneyRow] = []
    for r in raw:
        target = by_receipt.get(r["paymentId"]) if r["type"] == "paid_outside" and r["paymentId"] else None
        fix = None
        if r["type"] == "paid_outside" and r["paymentId"]:
            key = (target or {}).get("bookingId") or (target or {}).get("registrationId") or ""
            fix = fixes.get(key)
        prefix = f"{PAYMENT_PURPOSE_LABELS[r['purpose']]} · " if r["type"] == "paid_outside" and r["purpose"] in ("no_show_fee", "late_cancel_fee") else ""
        if r["sessionAt"]:
            description = f"{prefix}{r['description']} · {format_date_time(r['sessionAt'], tz, {'weekday': None, 'hour': None, 'minute': None})}"
        else:
            description = f"{prefix}{r['description']}"
        out.append(
            {
                "at": r["at"],
                "type": r["type"],
                "paymentId": None if r["type"] == "paid_outside" else r["paymentId"],
                "purpose": r["purpose"],
                "description": description,
                "payerName": r["payerName"],
                "amountCents": r["amountCents"],
                "processingFeeCents": r["processingFeeCents"],
                "platformFeeCents": r["platformFeeCents"],
                "netCents": r["netCents"],
                "detail": _row_detail(r["type"], r["amountCents"], r["processingFeeCents"], r["method"]),
                "whoText": who_text(r["playerName"], r["parentName"]),
                "fix": fix,
            }
        )
        if _not_recorded(out[-1]):
            out[-1]["detail"] = fill(MONEY_ROW_COPY["notRecorded"], paid=out[-1]["detail"] or MONEY_ROW_COPY["markedPaid"])
    return out


def money_totals(rows: list[MoneyRow]) -> MoneyTotals:
    def total(kinds: list[str], key: Literal["amountCents", "platformFeeCents", "processingFeeCents"]) -> int:
        return sum(r[key] for r in rows if r["type"] in kinds)

    collected = total(["payment", "paid_outside"], "amountCents")
    refunded = 0 - total(["refund", "sent_back"], "amountCents")
    platform = total(["payment", "refund"], "platformFeeCents")
    return {
        "collectedCents": collected,
        "refundedCents": refunded,
        "platformFeesCents": platform,
        "netCents": collected - refunded - platform,
        "processingFeesCents": total(["payment", "refund"], "processingFeeCents"),
        "disputedCents": total(["dispute"], "amountCents"),
        "paidOutsideCents": total(["paid_outside"], "amountCents"),
        "paidOutsideCount": sum(1 for r in rows if r["type"] == "paid_outside" and not _not_recorded(r)),
    }


async def money_month(db: Db, provider_id: str, month: str) -> MoneyMonth:
    if MONTH_PATTERN.fullmatch(month) is None:
        raise AppError("invalid_input", "Use a month like 2026-11.")
    provider = await require_provider(db, provider_id)
    tz = provider["timezone"]
    span = _month_range(month, tz)
    rows = await money_rows(db, provider_id, tz, span["from"], span["to"])
    totals = money_totals(rows)
    sessions = await maybe_one(db, SESSIONS_COUNT_SQL, [provider_id, span["from"], span["to"]])
    first = await maybe_one(db, FIRST_MONEY_SQL, [provider_id])
    assert first is not None
    event_days = await maybe_one(db, EVENT_DAYS_COUNT_SQL, [provider_id, span["from"], span["to"]])
    bits = [
        count_text(MONEY_LINE_LABELS["sessionsTaught"], sessions["n"] if sessions else 0),
        fill(MONEY_LINE_LABELS["paidOutsideCount"], n=str(totals["paidOutsideCount"]), amount=format_money(totals["paidOutsideCents"]))
        if totals["paidOutsideCount"]
        else None,
        count_text(MONEY_ROW_COPY["packsNotRecorded"], unrecorded) if (unrecorded := sum(1 for r in rows if _not_recorded(r))) else None,
    ]
    month_text = " · ".join([x for x in bits if x])
    return MoneyMonth(
        month=month,
        timezone=tz,
        collectedCents=totals["collectedCents"],
        refundedCents=totals["refundedCents"],
        platformFeesCents=totals["platformFeesCents"],
        processingFeesCents=totals["processingFeesCents"],
        netCents=totals["netCents"],
        disputedCents=totals["disputedCents"],
        paidOutsideCents=totals["paidOutsideCents"],
        paidOutsideCount=totals["paidOutsideCount"],
        feeLabel=fee_label(provider["plan"]),
        monthText=month_text,
        sessionsCount=sessions["n"] if sessions else 0,
        eventDaysCount=event_days["n"] if event_days else 0,
        firstMonth=str(zoned_parts(first["at"], tz)["date"])[:7],
        rows=rows,
    )


def _cell(value: str, text: bool = True) -> str:
    safe = f"'{value}" if text and _CELL_LEAD.match(value) else value
    return '"' + safe.replace('"', '""') + '"' if _CELL_QUOTE.search(safe) else safe


def _dollars(cents: int) -> str:
    return f"{'-' if cents < 0 else ''}{numbers.to_fixed(abs(cents) / 100, 2)}"


async def money_month_csv(db: Db, provider_id: str, month: str) -> MonthCsv:
    report = await money_month(db, provider_id, month)

    def local(at: datetime) -> str:
        parts = zoned_parts(at, report["timezone"])
        return f"{parts['date']} {parts['time']}"

    lines = [",".join(["Date", "Type", "Description", "Payer", "Purpose", "Price", "Processing fee", "Platform fee", "Net", "Payment ID"])]
    for r in report["rows"]:
        lines.append(
            ",".join(
                [
                    _cell(local(r["at"]), False),
                    _cell(_TYPE_LABELS[r["type"]]),
                    _cell(f"{r['description']} (amount not recorded)" if _not_recorded(r) else r["description"]),
                    _cell(r["payerName"]),
                    _cell(PAYMENT_PURPOSE_LABELS.get(r["purpose"], r["purpose"])),
                    "" if _not_recorded(r) else _dollars(r["amountCents"]),
                    _dollars(r["processingFeeCents"]),
                    _dollars(r["platformFeeCents"]),
                    "" if _not_recorded(r) else _dollars(0 if r["type"] == "dispute" else r["netCents"]),
                    _cell(r["paymentId"] or "", False),
                ]
            )
        )
    return MonthCsv(filename=f"vamoverse-{month}.csv", csv="\r\n".join(lines) + "\r\n")


def month_of(date: str) -> str:
    return date[:7]


def previous_month_of(month: str) -> str:
    return month_of(add_days(f"{month}-01", -1))
