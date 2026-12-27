from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db
from app.core.errors import fail
from app.core.text import fill
from app.domains.payments.repo.paid_fix import (
    MARK_PAID_WAYS_SQL,
    PAID_FIX_BOOKINGS_SQL,
    PAID_FIX_REGISTRATIONS_SQL,
)
from app.shared.format import lesson_what
from app.shared.wording import PAID_FIX_COPY, PAY_METHODS

if TYPE_CHECKING:
    from app.domains.payments.types import MarkPaidWays, MarkPaidWaysIds, OutsideMethod, PaidFix, PaidFixSource, PaidFixTarget


def outside_methods(methods: Sequence[str]) -> list[OutsideMethod]:
    return [m for m in PAY_METHODS if m != "card" and m in ("venmo", "zelle", "cash") and m in methods]


def reported_way(row: Mapping[str, Any]) -> str | None:
    return row["sentMethod"] if row["sentAt"] else None


def mark_paid_ways_for(methods: Sequence[str], card_trouble: bool, reported: str | None = None) -> list[OutsideMethod]:
    ways = outside_methods([*methods, reported] if reported else methods)
    return ways if ways or not card_trouble else outside_methods(["venmo", "zelle", "cash"])


def check_outside_method(methods: Sequence[str], method: str | None, card_trouble: bool = False, reported: str | None = None) -> None:
    allowed = mark_paid_ways_for(methods, card_trouble, reported)
    if not allowed:
        raise fail.bad_request("This only takes card payments, so it can’t be marked paid another way.", {"reason": "card_only"})
    if method and method not in allowed:
        raise fail.bad_request("That way to pay isn’t offered here.", {"reason": "method_not_accepted", "method": method})


def _view(target: PaidFixTarget, r: PaidFixSource) -> PaidFix:
    current = r["current"]
    return {
        "target": target,
        "methods": outside_methods(r["methods"]),
        "current": current if current in ("cash", "venmo", "zelle") else None,
        "changeLabel": PAID_FIX_COPY["change"],
        "notPaidLabel": PAID_FIX_COPY["notPaid"],
        "notPaidConfirm": (
            fill(
                PAID_FIX_COPY["notPaidConfirmReminders"] if r["reminds"] else PAID_FIX_COPY["notPaidConfirm"],
                what=lesson_what(r["what"], r["startsAt"], r["timezone"]) if r["startsAt"] else r["what"],
                name=r["payer"],
            )
        ),
    }


async def paid_fixes(db: Db, *, booking_ids: list[str] | None = None, registration_ids: list[str] | None = None) -> dict[str, PaidFix]:
    out: dict[str, PaidFix] = {}
    if booking_ids:
        rows = await db.query(PAID_FIX_BOOKINGS_SQL, [booking_ids, clock.business_now()])
        for r in rows:
            out[r["id"]] = _view({"bookingId": r["id"]}, r)
    if registration_ids:
        rows = await db.query(PAID_FIX_REGISTRATIONS_SQL, [registration_ids])
        for r in rows:
            out[r["id"]] = _view({"registrationId": r["id"]}, r)
    return out


async def mark_paid_ways(db: Db, ids: MarkPaidWaysIds) -> dict[str, MarkPaidWays]:
    rows = await db.query(
        MARK_PAID_WAYS_SQL,
        [ids.get("bookingIds", []), ids.get("registrationIds", []), clock.business_now()],
    )
    out: dict[str, MarkPaidWays] = {}
    for r in rows:
        ways = mark_paid_ways_for(r["methods"], r["trouble"], r["reported"])
        out[r["key"]] = {"markPaidMethods": ways, "markPaidMethod": next((m for m in ways if m == r["method"]), None)}
    return out
