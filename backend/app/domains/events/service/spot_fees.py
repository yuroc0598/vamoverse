from __future__ import annotations

from typing import Any

from app.core.db import Db, maybe_one
from app.domains.events.repo import spot_fees as repo
from app.domains.events.service.registration_records import get_registration
from app.domains.payments.service.orders import fee_shares


def spot_prices(price_cents: int, per_day_cents: int | None, day_count: int) -> list[int]:
    if day_count <= 0:
        return []
    if per_day_cents is not None:
        return [per_day_cents for _ in range(day_count)]
    base = price_cents // day_count
    return [base for _ in range(day_count - 1)] + [price_cents - base * (day_count - 1)]


async def split_day_fees(t: Db, regs: list[dict[str, Any]]) -> list[tuple[str, str, int]]:
    spots: list[tuple[str, str]] = []
    prices: list[int] = []
    for reg in regs:
        scheduled = await t.query(repo.EVENT_SCHEDULED_DAYS, [reg["eventId"]])
        days = scheduled if reg["dayIds"] is None else [d for d in scheduled if d["id"] in reg["dayIds"]]
        for day, price in zip(days, spot_prices(reg["price"], reg["perDay"], len(days)), strict=True):
            spots.append((reg["id"], day["id"]))
            prices.append(price)
    if not spots:
        return []
    return [(reg_id, day_id, share) for (reg_id, day_id), share in zip(spots, fee_shares(prices), strict=True)]


async def maybe_freeze_spots(t: Db, order_id: str | None, registration_id: str) -> None:
    if order_id is not None:
        if await maybe_one(t, repo.SPOT_ANY_FOR_ORDER, [order_id]):
            return
        if await maybe_one(t, repo.ORDER_UNPAID, [order_id]):
            return
        regs = await t.query(repo.ORDER_SPOT_REGS, [order_id])
    else:
        if await maybe_one(t, repo.SPOT_ANY_FOR_REG, [registration_id]):
            return
        reg = await get_registration(t, registration_id)
        regs = [{"id": reg["id"], "eventId": reg["eventId"], "price": reg["priceCents"], "perDay": reg["perDayCents"], "dayIds": reg["dayIds"]}] if reg else []
    if not regs:
        return
    for reg_id, day_id, share in await split_day_fees(t, regs):
        await t.query(repo.SPOT_INSERT, [reg_id, day_id, share])


async def stored_day_fee(t: Db, registration_id: str, day_id: str) -> int | None:
    row = await maybe_one(t, repo.SPOT_DAY_SHARE, [registration_id, day_id])
    return row["share"] if row else None


async def whole_fee_left(t: Db, registration_id: str) -> int | None:
    if not await maybe_one(t, repo.SPOT_ANY_FOR_REG, [registration_id]):
        return None
    [left] = await t.query(repo.WHOLE_FEE_LEFT, [registration_id])
    return left["cents"]
