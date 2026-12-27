from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.text import fill
from app.domains.bookings.service.links import booking_path
from app.domains.payments.service.orders import scheduled_charge_at
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import TO_PAY_COPY

if TYPE_CHECKING:
    from datetime import datetime

    from app.domains.accounts.types import ReaderName
    from app.domains.payments.types import LessonPaySqlRow, ToPayRow


def charge_at_for(row: LessonPaySqlRow, now: datetime) -> datetime | None:
    return scheduled_charge_at(
        {
            "plannedAt": row["plannedAt"],
            "cardSaved": row["cardSaved"],
            "payMethod": row["method"],
            "cardTiming": row["cardTiming"],
            "paymentStatus": row["status"],
            "bookingStatus": row["state"],
            "startsAt": row["startsAt"],
            "endsAt": row["endsAt"],
            "cancelWindowHours": row["windowHours"],
        },
        now,
    )


def scheduled_pay_row(row: LessonPaySqlRow, charge_at: datetime, twins: dict[str, ReaderName]) -> tuple[ToPayRow, int]:
    total = row["amountCents"]
    base = row["owedCents"]
    fee = total - base
    twin = twins.get(row["coachUserId"]) or {}
    return {
        "names": first_name(row["playerName"]),
        "self": row["self"],
        "playerId": row["playerId"],
        "managed": row["managed"],
        "coachName": first_name(row["coach"]),
        "coachUsername": twin.get("username"),
        "showUsername": bool(twin.get("showUsername")) and bool(twin.get("username")),
        "note": None,
        "waiting": False,
        "held": False,
        "cardFailed": False,
        "feeKind": None,
        "orderId": row["orderId"],
        "dueText": fill(
            TO_PAY_COPY["cardScheduled"],
            total=format_money(total),
            base=format_money(base),
            fee=format_money(fee),
            when=format_date_time(charge_at, row["timezone"]),
        ),
        "due": None,
        "card": None,
        "orCard": None,
        "claim": None,
        "claimCents": 0,
        "bookingId": row["id"],
        "registrationId": None,
        "playerName": row["playerName"],
        "title": row["title"],
        "whenText": format_date_time(row["startsAt"], row["timezone"]),
        "amountCents": total,
        "amountText": format_money(total),
        "howText": None,
        "method": "card",
        "link": booking_path(row["id"]),
        "acceptedMethods": row["acceptedMethods"],
        "dueAt": row["dueAt"],
        "scheduled": True,
        "chargeAt": charge_at,
        "cardSetup": False,
        "timeZone": row["timezone"],
    }, total
