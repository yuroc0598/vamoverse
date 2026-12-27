from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.core.numbers import round_half_up
from app.domains.events.repo import parts as repo
from app.domains.events.service import spot_fees as spot_fees_svc
from app.domains.events.service.registration_records import get_registration
from app.domains.events.service.views import list_days
from app.shared.time import format_date_time

if TYPE_CHECKING:
    from app.domains.events.types import EventDayView, EventRow, PayPart, RegistrationRow


def split_even(total: int, n: int) -> list[int]:
    if n <= 0:
        return []
    base, rem = divmod(max(0, total), n)
    return [base + (1 if i < rem else 0) for i in range(n)]


def day_label(day: EventDayView, timezone: str) -> str:
    return format_date_time(day["startsAt"], timezone, {"hour": None, "minute": None})


async def parts_for_reg(db: Db, event: EventRow, reg: RegistrationRow) -> list[PayPart]:
    if reg["status"] in ("withdrawn", "cancelled", "expired", "declined"):
        return []
    all_days = await list_days(db, event["id"])
    days = [] if reg["status"] == "late_cancelled" else [d for d in all_days if d["id"] in reg["dayIds"] and d["status"] == "scheduled"]
    kept_rows = await db.query(repo.KEPT_FOR_REG, [reg["id"]])
    kept = {row["dayId"]: row["kept"] for row in kept_rows}
    day_value = max(0, reg["priceCents"] - sum(kept.values()))
    parts: list[PayPart] = []
    value, active = day_value, len(days)
    for day in days:
        share = reg["perDayCents"] if reg["perDayCents"] is not None else round_half_up(value / max(1, active))
        parts.append(
            {
                "child": reg["playerName"],
                "day": day_label(day, event["timezone"]),
                "dayId": day["id"],
                "amountCents": share,
                "lateFeeCents": 0,
                "cardFeeCents": await spot_fees_svc.stored_day_fee(db, reg["id"], day["id"]),
            }
        )
        value = max(0, value - share)
        active -= 1
    by_id = {d["id"]: d for d in all_days}
    for row in kept_rows:
        day = by_id.get(row["dayId"])
        if day is None or (reg["status"] != "late_cancelled" and row["dayId"] in reg["dayIds"]):
            continue
        parts.append(
            {
                "child": reg["playerName"],
                "day": day_label(day, event["timezone"]),
                "dayId": row["dayId"],
                "amountCents": 0,
                "lateFeeCents": row["kept"],
                "cardFeeCents": None,
            }
        )
    return parts


async def parts_for(db: Db, event: EventRow, registration_ids: list[str]) -> list[PayPart]:
    parts: list[PayPart] = []
    for registration_id in registration_ids:
        reg = await get_registration(db, registration_id)
        if reg is not None and reg["eventId"] == event["id"]:
            parts.extend(await parts_for_reg(db, event, reg))
    return parts
