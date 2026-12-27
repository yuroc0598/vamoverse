from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import date, datetime, timedelta
from typing import TYPE_CHECKING, Any, Literal, NotRequired, TypedDict
from zoneinfo import ZoneInfo

from app.core.clock import Instant
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.payments.repo import orders as repo
from app.domains.payments.service.order_summary import summarize_order
from app.shared.events_format import camp_days_label, event_days_label, short_time
from app.shared.fees import processing_fee_cents
from app.shared.format_groups import name_list
from app.shared.format_money import format_money
from app.shared.names import each_person, first_name
from app.shared.pay_methods import method_label
from app.shared.time import format_date_time

if TYPE_CHECKING:
    from app.domains.payments.types import CompletedRow, LedgerEvent, NewOrder, OrderItem, OrderRow, OrderSummary, PayFor, RefundEventRow


_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def _calendar_day(day: str) -> str:
    year, month, dom = (int(x) for x in day.split("-"))
    parsed = date(year, month, dom)
    return f"{_WEEKDAYS[parsed.weekday()]}, {_MONTHS[month - 1]} {dom}"


def occurrence_date(
    e: LedgerEvent, fallback: datetime, zone: str, billed: Sequence[datetime | str] | None = None, camp: Sequence[datetime | str] | None = None
) -> str:
    if e["startsAt"] and e["timezone"]:
        day = format_date_time(e["startsAt"], e["timezone"], {"hour": None, "minute": None})
        if (e.get("sameDaySessions") or 1) > 1:
            day += f" at {short_time(e['startsAt'], e['timezone'])}"
        return day
    days = [d for d in (billed or []) if d is not None]
    if days and e["timezone"]:
        zone_info = ZoneInfo(e["timezone"])
        dates = sorted({(d if isinstance(d, datetime) else datetime.fromisoformat(str(d))).astimezone(zone_info).date().isoformat() for d in days})
        shared = camp_days_label(days, [c for c in (camp or []) if c is not None] or days, e["timezone"])
        if shared is not None:
            return shared
        if len(dates) > 1:
            return event_days_label(dates)
    if e["firstDay"]:
        return _calendar_day(e["firstDay"])
    return format_date_time(fallback, zone, {"hour": None, "minute": None})


MAX_ORDER_PLAYERS = 6


def fee_shares(prices: list[int]) -> list[int]:
    total = sum(prices)
    fee = processing_fee_cents(total)
    if not total:
        return [0 for _ in prices]
    shares = [(fee * p) // total for p in prices]
    shares[-1] += fee - sum(shares)
    return shares


class SpotRefund(TypedDict):
    priceCents: int
    feeCents: int
    refundCents: int


class SpotRefundQuote(TypedDict):
    refundCents: int
    keptCents: int
    perSpot: list[SpotRefund]


def quote_spot_refund(prices_cents: list[int], fee_shares_cents: list[int], paid_cents: int, leaving_indexes: list[int]) -> SpotRefundQuote:
    leaving = {i for i in leaving_indexes if 0 <= i < len(prices_cents)}
    totals = [max(prices_cents[i], 0) + max(fee_shares_cents[i] if i < len(fee_shares_cents) else 0, 0) for i in range(len(prices_cents))]
    refund = min(sum(totals[i] for i in leaving), max(paid_cents, 0))
    per: list[SpotRefund] = []
    left = refund
    for i, price in enumerate(prices_cents):
        fee = fee_shares_cents[i] if i < len(fee_shares_cents) else 0
        price = max(price, 0)
        fee = max(fee, 0)
        take = min(price + fee, left) if i in leaving else 0
        left -= take
        per.append({"priceCents": price, "feeCents": fee, "refundCents": take})
    return {"refundCents": refund, "keptCents": max(paid_cents, 0) - refund, "perSpot": per}


type BackWay = Literal["card", "coach_sends", "if_arrived", "prepaid", "off_bill", "not_charged", "nothing"]
_BACK_ORDER: tuple[BackWay, ...] = ("card", "coach_sends", "if_arrived", "off_bill", "not_charged")

type BackMethod = Literal["venmo", "zelle", "cash"] | None


class BackLineInput(TypedDict):
    priceCents: int
    cardFeeCents: int
    way: BackWay
    method: BackMethod
    lessons: int


class BackLine(TypedDict):
    way: BackWay
    method: BackMethod
    priceCents: int
    cardFeeCents: int
    lessons: int


class MoneyBack(TypedDict):
    totalCents: int
    lines: list[BackLine]


class BackSum(TypedDict):
    way: BackWay
    cents: int


class CancelMoney(TypedDict):
    freeUntil: Instant | None
    freeBecause: Literal["rule", "no_fee", "coach_moved"] | None
    windowHours: int
    feePercent: int
    started: bool
    paidCents: int
    chargedCents: NotRequired[int]
    owedCents: int
    lateFeeCents: int
    cardFeeKeptCents: int
    prepaidUsed: bool
    chargeAt: Instant | None
    remainingBillCents: int | None
    reportedCents: NotRequired[int | None]
    receivedCents: NotRequired[int]
    comesBackCents: NotRequired[int]
    backByWay: NotRequired[list[BackSum]]
    back: MoneyBack


def money_back_for_spots(spots: list[BackLineInput]) -> MoneyBack:
    lines: list[BackLine] = []
    for spot in spots:
        if spot["way"] in ("coach_sends", "if_arrived") and spot["method"] is None:
            raise ValueError(f"method is required for {spot['way']}")
        price = max(spot["priceCents"], 0)
        fee = max(spot["cardFeeCents"], 0)
        lessons = max(spot["lessons"], 0)
        if spot["way"] in ("prepaid", "nothing"):
            price = 0
            fee = 0
        if spot["way"] != "prepaid":
            lessons = 0
        lines.append({"way": spot["way"], "method": spot["method"], "priceCents": price, "cardFeeCents": fee, "lessons": lessons})
    if not lines:
        lines = [{"way": "nothing", "method": None, "priceCents": 0, "cardFeeCents": 0, "lessons": 0}]
    return {"totalCents": sum(line["priceCents"] + line["cardFeeCents"] for line in lines), "lines": lines}


def with_sums(money: CancelMoney, received_cents: int) -> CancelMoney:
    sums: dict[BackWay, int] = dict.fromkeys(_BACK_ORDER, 0)
    for line in money["back"]["lines"]:
        if line["way"] in sums:
            sums[line["way"]] += line["priceCents"] + line["cardFeeCents"]
    return {
        **money,
        "receivedCents": received_cents,
        "comesBackCents": sums["card"] + sums["coach_sends"],
        "backByWay": [{"way": way, "cents": cents} for way, cents in sums.items() if cents > 0],
    }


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


def pay_for(together: Mapping[str, Any] | None, own_id: str, own_name: str) -> PayFor:
    if together:
        return {"ids": together["ids"], "playersText": together["players"]}
    return {"ids": [own_id], "playersText": first_name(own_name)}


_GENERIC_LESSONS = {"private lesson", "group lesson", "semi-private lesson", "semi private lesson", "paid hitting"}


def bill_title(title: str, people: list[tuple[str, bool]], registration: bool, refund: bool = False) -> str:
    named = [(name, kid) for name, kid in people if name]
    if len(named) > 1:
        names = [name for name, _ in named]
        suffix = players_text(names)
        base = title if suffix and title.endswith(f"· {suffix}") else (f"{title} · {suffix}" if names else title)
    elif len(named) == 1:
        name, kid = named[0]
        if not kid:
            base = title
        elif registration:
            base = title if title.endswith(f"· {name}") else f"{title} · {name}"
        elif title.startswith(f"{name}’s "):
            base = title
        else:
            small = title.lower() if title.lower() in _GENERIC_LESSONS else title
            base = f"{name}’s {small}"
    else:
        base = title
    if refund and "’s " not in base and " · " not in base and base.lower() in _GENERIC_LESSONS:
        return f"Refund for {base.lower()}"
    return f"Refund for {base}" if refund else base


def refund_title(title: str, people: list[tuple[str, bool]]) -> str:
    named = [(name, kid) for name, kid in people if name]
    if len(named) != 1:
        return bill_title(title, people, False, refund=True)
    name, kid = named[0]
    small = title.lower() if title.lower() in _GENERIC_LESSONS else title
    if not kid or title.startswith(f"{name}’s "):
        return f"Refund for {small if not kid else title}"
    return f"Refund for {name}’s {small}"


def use_by_day(expires_at: datetime | None, zone: str) -> str | None:
    if expires_at is None:
        return None
    try:
        day = expires_at.astimezone(ZoneInfo(zone)).date()
    except Exception:
        day = expires_at.astimezone(ZoneInfo("UTC")).date()
    return day.isoformat()


class ScheduledChargeSource(TypedDict):
    plannedAt: datetime | str | None
    cardSaved: bool
    payMethod: str | None
    cardTiming: str | None
    paymentStatus: str
    bookingStatus: str
    startsAt: datetime | str | None
    endsAt: datetime | str | None
    cancelWindowHours: int | float | None


def scheduled_charge_at(source: ScheduledChargeSource, now: datetime) -> datetime | None:
    if source["paymentStatus"] == "failed" or source["bookingStatus"] not in ("confirmed", "attended", "late_cancelled", "no_show"):
        return None
    planned_at = source["plannedAt"]
    if planned_at is not None:
        moment = planned_at if isinstance(planned_at, datetime) else datetime.fromisoformat(planned_at)
        return moment if moment > now else None
    if source["payMethod"] != "card" or source["paymentStatus"] != "due" or not source["cardSaved"]:
        return None
    not_recorded = source["bookingStatus"] == "confirmed"
    if source["cardTiming"] == "after_session" and source["endsAt"] is not None:
        end = source["endsAt"] if isinstance(source["endsAt"], datetime) else datetime.fromisoformat(source["endsAt"])
        charge = end + timedelta(hours=2)
        return charge if charge > now or not_recorded else None
    if source["cardTiming"] == "day_before" and source["startsAt"] is not None and source["cancelWindowHours"] is not None:
        start = source["startsAt"] if isinstance(source["startsAt"], datetime) else datetime.fromisoformat(source["startsAt"])
        charge = start - timedelta(hours=source["cancelWindowHours"])
        return charge if charge > now or not_recorded else None
    return None


def group_title(lead_title: str, kind: str, whole: bool, people: list[tuple[str, bool]], all_reg: bool) -> str:
    if kind == "purchase":
        return lead_title
    if whole:
        return bill_title(lead_title.split(" · ")[0], people, all_reg)
    return bill_title(lead_title, people, kind == "registration")


def group_people(members: list[tuple[str, str | None, bool | None]]) -> list[tuple[str, bool]]:
    return list({mid: (first_name(player or ""), bool(kid)) for mid, player, kid in members}.values())


def completed_people(items: list[CompletedRow] | list[RefundEventRow]) -> list[tuple[str, bool]]:
    ranked = sorted(items, key=lambda e: (e["orderPos"] is None, e["orderPos"] or 0, e["placedId"] or e["rowId"]))
    return list({e.get("playerId") or e["player"] or e["rowId"]: (first_name(e["player"] or ""), bool(e["isKid"])) for e in ranked}.values())


def got_it_what(kind: str, title: str, event_title: str | None, people: list[tuple[str, bool]]) -> str:
    if kind == "registration":
        names = players_text([name for name, _ in people])
        base = event_title or title
        if names and base.endswith(f"({names})"):
            return base
        return f"{base} ({names})" if names else base
    named = [(name, kid) for name, kid in people if name]
    if len(named) == 1 and not named[0][1] and title.lower() in _GENERIC_LESSONS:
        return f"a {title.lower()}"
    return bill_title(title, people, False)


def got_it_confirm(payer: str, cents: int, method: str | None, what: str, day: str | None) -> str:
    if method == "cash":
        how = " in cash"
    elif method in ("venmo", "zelle"):
        how = f" by {method_label(method)}"
    else:
        how = ""
    tail = f", {day}" if day else ""
    return f"Received {format_money(cents)} from {payer}{how} for {what}{tail}?"


def remind_confirm(payer: str, cents: int, title: str, days: str | None = None) -> str:
    tail = f", {days}" if days else ""
    return f"Remind {payer} about {format_money(cents)} for {title}{tail}?"


LIVE = frozenset(["held", "offered", "invited", "confirmed", "attended", "late_cancelled", "no_show"])


async def order_summary(db: Db, order_id: str | None, family: bool = True) -> OrderSummary | None:
    if not order_id:
        return None
    order = await get_order(db, order_id)
    if order is None:
        return None
    items = [i for i in await order_items(db, order) if i["status"] in LIVE]
    if len(items) < 2:
        return None
    return await summarize_order(db, order, items, players_text(each_person((i["playerId"], i["playerName"]) for i in items)), family)
