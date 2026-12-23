from __future__ import annotations

from typing import TYPE_CHECKING, Any, Literal

from app.core import text as textmod
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.payments.repo import orders as repo
from app.shared.fees import processing_fee_cents
from app.shared.format_groups import name_list
from app.shared.format_money import format_money
from app.shared.names import first_name
from app.shared.wording import ORDER_COPY

if TYPE_CHECKING:
    from app.domains.payments.types import NewOrder, OrderItem, OrderRow, OrderSummary

MAX_ORDER_PLAYERS = 6


def fee_shares(prices: list[int]) -> list[int]:
    total = sum(prices)
    fee = processing_fee_cents(total)
    if not total:
        return [0 for _ in prices]
    shares = [(fee * p) // total for p in prices]
    shares[-1] += fee - sum(shares)
    return shares


async def find_order(db: Db, payer_user_id: str, request_id: str) -> OrderRow | None:
    return await maybe_one(db, repo.FIND_ORDER, [payer_user_id, request_id])


async def get_order(db: Db, order_id: str, *, for_update: bool | None = None) -> OrderRow | None:
    return await maybe_one(db, repo.GET_ORDER_FOR_UPDATE if for_update else repo.GET_ORDER, [order_id])


async def create_order(t: Db, o: NewOrder) -> str:
    order_id = new_id("ord")
    rows = await t.query(repo.INSERT_ORDER, [order_id, o["payerUserId"], o["providerId"], o["kind"], o["requestId"], o["payMethod"]])
    if not rows:
        raise fail.conflict("This was already sent. Open it from your calendar.", {"reason": "order_exists"})
    return order_id


async def order_has_open_claim(t: Db, table: Literal["bookings", "event_registrations"], order_id: str) -> bool:
    sql = repo.OPEN_CLAIM_BOOKINGS if table == "bookings" else repo.OPEN_CLAIM_REGISTRATIONS
    return bool(await t.query(sql, [order_id]))


async def order_is_pay_later(t: Db, order_id: str) -> bool:
    return bool(await t.query(repo.PAY_LATER, [order_id]))


async def reshare_order(t: Db, order_id: str | None) -> None:
    order = await get_order(t, order_id) if order_id else None
    if order is None:
        return
    table = "bookings" if order["kind"] == "booking" else "event_registrations"
    rows = await t.query(repo.reshare_list_sql(table), [order["id"]])
    shares = fee_shares([r["price"] for r in rows])
    for i, r in enumerate(rows):
        await t.query(repo.reshare_update_sql(table), [r["id"], shares[i]])


async def cancel_order_checkouts(t: Db, order_id: str) -> list[str]:
    rows = await t.query(repo.CANCEL_ORDER, [order_id])
    return [r["id"] for r in rows]


async def reuse_group(t: Db, order_id: str, want: list[dict[str, Any]], column: Literal["booking_id", "registration_id"]) -> list[str] | None:
    pending = await t.query(repo.reuse_group_sql(column), [order_id])
    if len(pending) != len(want) or len({p["lead"] for p in pending}) != 1:
        return None
    ids: list[str] = []
    for w in want:
        found = next(
            (x for x in pending if x["target"] == w["id"] and x["amountCents"] == w["amountCents"] and x["feeCents"] == w["feeCents"]),
            None,
        )
        if found is None:
            return None
        ids.append(found["id"])
    lead = pending[0]["lead"]
    return ids if not lead or lead in ids else None


async def order_items(db: Db, order: OrderRow) -> list[OrderItem]:
    table = "bookings" if order["kind"] == "booking" else "event_registrations"
    return await db.query(repo.order_items_sql(table), [order["id"]])


def players_text(names: list[str]) -> str:
    return name_list([first_name(n) for n in names])


LIVE = frozenset(["held", "offered", "invited", "confirmed", "attended", "late_cancelled", "no_show"])


async def order_summary(db: Db, order_id: str | None) -> OrderSummary | None:
    if not order_id:
        return None
    order = await get_order(db, order_id)
    if order is None:
        return None
    items = [i for i in await order_items(db, order) if i["status"] in LIVE]
    if len(items) < 2:
        return None
    total_cents = sum(i["priceCents"] + i["feeCents"] for i in items)
    players = players_text([i["playerName"] for i in items])
    if all(i["priceCents"] == items[0]["priceCents"] and i["feeCents"] == 0 for i in items):
        text = textmod.fill(ORDER_COPY["playersEach"], each=format_money(items[0]["priceCents"]))
    else:
        text = ORDER_COPY["players"]
    text = textmod.fill(text, players=players, amount=format_money(total_cents))
    return {"id": order["id"], "totalCents": total_cents, "totalText": format_money(total_cents), "playersText": players, "text": text}
