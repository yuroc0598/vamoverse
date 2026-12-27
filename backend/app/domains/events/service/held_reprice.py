from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.events.repo import held_reprice as repo
from app.domains.payments.service.orders import cancel_order_checkouts, reshare_order
from app.shared.format import format_money
from app.shared.time import today_in

if TYPE_CHECKING:
    from app.domains.events.types import RegistrationRow, RepriceNotice


async def sync_held_price(t: Db, reg_id: str) -> RepriceNotice | None:
    reg = await maybe_one(t, repo.HELD_REG, [reg_id])
    if reg is None or reg["status"] != "held":
        return None
    if reg["paid"] or reg["paidExternal"] or reg["sentAt"]:
        return None
    if reg["optionId"] is None:
        return None
    event = await maybe_one(t, repo.EVENT_MODE, [reg["eventId"]])
    if event is None or event["mode"] == "per_day":
        return None
    option = await maybe_one(t, repo.OPTION_PRICE, [reg["optionId"]])
    if option is None:
        return None
    if option["dayIds"] is not None:
        scope = set(option["dayIds"])
        mine = set(reg["dayIds"]) if reg["dayIds"] is not None else set(scope)
    else:
        ever = {row["id"] for row in await t.query(repo.ALL_EVENT_DAYS, [reg["eventId"]])}
        scope = ever
        mine = set(reg["dayIds"]) if reg["dayIds"] is not None else set(ever)
    if mine != scope:
        return None
    scheduled = {row["id"] for row in await t.query(repo.SCHEDULED_EVENT_DAYS, [reg["eventId"]])}
    if any(day_id not in scheduled for day_id in scope):
        return None
    if option["earlyPrice"] is not None and option["earlyUntil"] is not None and today_in(event["timezone"], clock.now()) <= option["earlyUntil"]:
        now = option["earlyPrice"]
    else:
        now = option["price"]
    if now == reg["priceCents"]:
        return None
    was = reg["priceCents"]
    await t.query(repo.REPRICE_ROW, [reg_id, now])
    order_row = await maybe_one(t, repo.REG_ORDER, [reg_id])
    if order_row and order_row["orderId"]:
        await reshare_order(t, order_row["orderId"])
    return {"wasCents": was, "nowCents": now}


async def sync_event_held(t: Db, event_id: str) -> list[RepriceNotice]:
    out = []
    for row in await t.query(repo.HELD_UNPAID, [event_id]):
        notice = await sync_held_price(t, row["id"])
        if notice:
            out.append(notice)
    return out


def reprice_line(was_cents: int, now_cents: int) -> str:
    return f"It now costs {format_money(now_cents)}, not {format_money(was_cents)}. Nothing was booked or charged."


async def sync_held_terms(t: Db, reg_id: str) -> None:
    reg = await maybe_one(t, repo.HELD_REG, [reg_id])
    if reg is None or reg["status"] != "held":
        return
    if reg["paid"] or reg["paidExternal"] or reg["sentAt"]:
        return
    terms = await maybe_one(t, repo.EVENT_TERMS, [reg["eventId"]])
    if terms is None:
        return
    if reg["fullDays"] is None or (reg["fullDays"], reg["latePct"]) == (terms["fullDays"], terms["latePct"]):
        return
    await t.query(repo.TERMS_SYNC, [reg_id, terms["fullDays"], terms["latePct"]])


async def sync_event_held_terms(t: Db, event_id: str) -> None:
    terms = await maybe_one(t, repo.EVENT_TERMS, [event_id])
    if terms is None:
        return
    for row in await t.query(repo.HELD_UNPAID, [event_id]):
        await sync_held_terms(t, row["id"])


async def sync_order_held(t: Db, order_id: str, regs: list[RegistrationRow]) -> tuple[RepriceNotice | None, list[str]]:
    notices: dict[str, RepriceNotice] = {}
    for reg in regs:
        notice = await sync_held_price(t, reg["id"])
        if notice:
            notices[reg["id"]] = notice
        await sync_held_terms(t, reg["id"])
    if not notices:
        return None, []
    by_id = {reg["id"]: reg for reg in regs}
    changed = set(notices)
    total: RepriceNotice = {
        "wasCents": sum((notices[i]["wasCents"] if i in changed else by_id[i]["priceCents"]) for i in by_id),
        "nowCents": sum((notices[i]["nowCents"] if i in changed else by_id[i]["priceCents"]) for i in by_id),
    }
    return total, await cancel_order_checkouts(t, order_id)
