from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal

from app.core import clock
from app.core.db import Db, dry_run, maybe_one
from app.core.errors import AppError, fail
from app.domains.bookings.repo import move_requests as move_repo
from app.domains.bookings.service.move_money import back_for_booking
from app.domains.bookings.service.move_views import is_expired, open_change_for_booking
from app.domains.events.repo import parts as parts_repo
from app.domains.events.service.day_move_money import day_back_for
from app.domains.events.service.parts import split_even
from app.domains.events.service.perms import require_perms
from app.domains.payments.repo import order_payment as repo
from app.domains.payments.service.order_status import _pending_members
from app.domains.payments.service.orders import get_order, group_people, group_title, players_text
from app.shared.due_day import due_day
from app.shared.format_money import format_money
from app.shared.names import each_person, first_name
from app.shared.time import format_date_time
from app.shared.time_display import format_session_range

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.payments.types import OrderPayment, OrderPaymentLine, OrderRow, StatusScope, StatusViewer

_DAY: dict[str, Any] = {"hour": None, "minute": None}
_FEE_PURPOSES = ("late_cancel_fee", "no_show_fee")
_FEE_PAID = ("succeeded", "partially_refunded", "refunded")
_ANSWERED = ("yes", "seen", "cant")


async def _parties(db: Db, order: OrderRow) -> dict[str, Any]:
    row = await maybe_one(db, repo.ORDER_PARTIES, [order["id"]])
    assert row is not None
    return row


async def _read_order(db: Db, actor: Actor, order_id: str) -> OrderRow:
    order = await get_order(db, order_id)
    if order is None:
        raise fail.not_found("Booking")
    if order["payerUserId"] == actor["userId"]:
        return order
    if order["kind"] == "booking":
        if actor.get("providerId") != order["providerId"]:
            raise fail.not_found("Booking")
        return order
    first = await maybe_one(db, repo.FIRST_ORDER_EVENT, [order_id])
    if not first:
        raise fail.not_found("Sign-up")
    try:
        await require_perms(db, actor, first["eventId"], "canManageMoney")
    except AppError:
        raise fail.not_found("Sign-up") from None
    return order


async def _open_positions(db: Db, order: OrderRow, ids: list[str]) -> tuple[list[str], int, set[str]]:
    scope: StatusScope = {"bookingIds": ids} if order["kind"] == "booking" else {"registrationIds": ids}
    viewer: StatusViewer = {"userId": order["payerUserId"], "providerId": order["providerId"]}
    states: list[str] = []
    left = 0
    seen: set[str] = set()
    open_ids: set[str] = set()
    for member in await _pending_members(db, viewer, scope, early=True):
        if member["orderId"] != order["id"]:
            continue
        key = f"{member['kind']}:{member['id']}"
        if key not in seen:
            seen.add(key)
            states.append(member["state"])
            left += member["sentCents"] if member["state"] == "sent" and member["sentCents"] is not None else member["baseCents"]
            open_ids.add(member["id"])
    return states, left, open_ids


def _status_of(states: list[str]) -> tuple[Literal["paid", "due", "failed", "sent"], str | None]:
    if any(state == "failed" for state in states):
        return "failed", "failed"
    if any(state in ("due", "held") for state in states):
        return "due", "due"
    if any(state == "sent" for state in states):
        return "sent", "sent"
    return "paid", None


def _day_text(at: datetime | str, zone: str) -> str:
    return format_date_time(at, zone, _DAY)


def _back_text(cents: int) -> str | None:
    return f"{format_money(cents)} back" if cents > 0 else None


def _event_kind(registration: bool, row: dict[str, Any]) -> Literal["camp", "clinic", "tournament"] | None:
    if not registration:
        return "clinic"
    if row["eventKind"] == "match":
        return "tournament"
    if row["eventKind"] == "camp":
        return "camp"
    return None


async def _booking_move_back(db: Db, session_id: str, player_id: str | None, booking: dict[str, Any]) -> str | None:
    change = await open_change_for_booking(db, session_id)
    if change is None:
        return None
    answers = {row["playerId"]: row["answer"] for row in await db.query(move_repo.ANSWERS_OF, [change["id"]])}
    if player_id is not None and answers.get(player_id) in _ANSWERED:
        return None
    back = await back_for_booking(db, booking)
    return _back_text(back["totalCents"])


async def _day_move_back(db: Db, day_id: str, player_id: str | None, reg: dict[str, Any]) -> str | None:
    change = await maybe_one(db, repo.OPEN_DAY_CHANGES, [day_id])
    if change is None or is_expired(change, clock.business_now()):
        return None
    answers = {row["playerId"]: row["answer"] for row in await db.query(move_repo.ANSWERS_OF, [change["id"]])}
    if player_id is not None and answers.get(player_id) in _ANSWERED:
        return None
    back = await dry_run(lambda t: day_back_for(t, reg, day_id))
    return _back_text(back["totalCents"])


async def _received_cents(db: Db, order: OrderRow, ids: list[str]) -> dict[str, int]:
    column = "booking_id" if order["kind"] == "booking" else "registration_id"
    return {row["itemId"]: row["cents"] for row in await db.query(repo.RECEIVED_CENTS.replace("__col__", column), [ids])}


def _reported(row: dict[str, Any]) -> bool:
    return row["sentAt"] is not None and row["notReceivedAt"] is None


def _fee_cents(row: dict[str, Any], received: int) -> int | None:
    if _reported(row) or row["status"] not in ("late_cancelled", "no_show"):
        return None
    if row["paymentStatus"] in ("due", "failed"):
        return row["balanceDueCents"] if row["balanceDueCents"] is not None else row["priceCents"]
    return received if 0 < received < row["priceCents"] else None


async def _booking_lines(db: Db, rows: list[dict[str, Any]], received: dict[str, int]) -> tuple[list[OrderPaymentLine], int]:
    by_item: dict[str, list[dict[str, Any]]] = {}
    due: dict[str, int] = {}
    if rows:
        for pay in await db.query(repo.BOOKING_PAYMENTS, [[row["id"] for row in rows]]):
            by_item.setdefault(pay["itemId"], []).append(pay)
        for entry in await db.query(repo.BOOKING_REFUNDS_DUE, [[row["id"] for row in rows]]):
            due[entry["itemId"]] = entry["due"]
    lines: list[OrderPaymentLine] = []
    for row in rows:
        pays = by_item.get(row["id"], [])
        back_cents = sum(pay["refundCents"] + pay["feeRefundCents"] for pay in pays) + due.get(row["id"], 0)
        late_cents = sum(pay["amountCents"] for pay in pays if pay["purpose"] in _FEE_PURPOSES and pay["status"] in ("succeeded", "pending"))
        fee = _fee_cents(row, received.get(row["id"], 0))
        if fee is not None and row["status"] == "late_cancelled":
            late_cents = fee
        cancelled = row["status"] == "cancelled" or row["sessionStatus"] == "cancelled"
        back_text = _back_text(back_cents)
        if back_text is None and not cancelled:
            back_text = await _booking_move_back(db, row["sessionId"], row["playerId"], row)
        lines.append(
            {
                "whenText": format_session_range(row["startsAt"], row["endsAt"], row["timezone"]),
                "place": row["place"],
                "playersText": first_name(row["playerName"] or ""),
                "amountCents": fee if fee is not None and row["status"] == "no_show" else row["priceCents"],
                "lateFeeCents": late_cents,
                "lateBilled": late_cents > 0,
                "cancelled": cancelled,
                "billed": not cancelled or _reported(row) or received.get(row["id"], 0) > 0,
                "backText": back_text,
            }
        )
    return lines, sum(row["priceCents"] for row in rows)


async def _reg_lines(db: Db, rows: list[dict[str, Any]], received: dict[str, int]) -> tuple[list[OrderPaymentLine], int]:
    by_item: dict[str, list[dict[str, Any]]] = {}
    if rows:
        for pay in await db.query(repo.REG_PAYMENTS, [[row["id"] for row in rows]]):
            by_item.setdefault(pay["itemId"], []).append(pay)
    lines: list[OrderPaymentLine] = []
    recorded: dict[tuple[str, str], int] = {}
    due: dict[str, int] = {}
    total = 0
    if rows:
        for entry in await db.query(repo.DAY_RECORDED, [[row["id"] for row in rows]]):
            recorded[(entry["regId"], entry["dayId"])] = entry["back"]
        for entry in await db.query(repo.REG_REFUNDS_DUE, [[row["id"] for row in rows]]):
            due[entry["itemId"]] = entry["due"]
    for row in rows:
        full = row["billedDayIds"] or row["optionDayIds"] or []
        current = set(row["dayIds"] or full)
        days = await db.query(repo.ORDER_DAYS, [full, row["billedDayStarts"] or []]) if full else []
        kept = {kept_row["dayId"]: kept_row["kept"] for kept_row in await db.query(parts_repo.KEPT_FOR_REG, [row["id"]])}
        pays = by_item.get(row["id"], [])
        pool = sum(pay["refundCents"] + pay["feeRefundCents"] for pay in pays) + due.get(row["id"], 0)
        reg_cancelled = row["status"] in ("cancelled", "withdrawn")
        family_off = [day["id"] for day in days if day["id"] not in current]
        kept_off = sum(kept.get(day_id, 0) for day_id in family_off)
        live_count = len([day for day in days if day["id"] in current and day["status"] != "cancelled"])
        principal_back = sum(pay["refundCents"] for pay in pays) + due.get(row["id"], 0)
        gross = (row["priceCents"] - kept_off) * len(days) // live_count if days and live_count > 0 else row["priceCents"] + principal_back
        late_ids = set(row["billedLateDayIds"] or []) if row["billedDayIds"] else {day_id for day_id, cents in kept.items() if cents > 0}
        if row["paymentStatus"] in ("paid", "paid_external", "refunded") and not late_ids:
            gross = received.get(row["id"], 0) or gross
        shares = split_even(gross, len(days))
        off = [i for i, day in enumerate(days) if reg_cancelled or day["id"] not in current or day["status"] == "cancelled"]
        exact = [sum(pay["refundCents"] + pay["feeRefundCents"] for pay in pays if pay["refundDayId"] == day["id"]) for day in days]
        exact = [amount + recorded.get((row["id"], day["id"]), 0) for amount, day in zip(exact, days, strict=True)]
        for i, day in enumerate(days):
            if day["id"] not in family_off:
                continue
            exact[i] += max(0, shares[i] - kept.get(day["id"], 0) - exact[i])
        targets = [i for i in off if days[i]["id"] not in family_off] or off or list(range(len(days)))
        rest = split_even(max(0, pool - sum(exact)), len(targets))
        extra = [0] * len(days)
        for pos, i in enumerate(targets):
            extra[i] = rest[pos]
        for pos, (day, share) in enumerate(zip(days, shares, strict=True)):
            day_back = exact[pos] + extra[pos]
            late_billed = day["id"] in late_ids
            cancelled = reg_cancelled or day["id"] not in current or day["status"] == "cancelled"
            left_free = row["status"] == "late_cancelled" and bool(kept) and not late_billed
            back_text = _back_text(day_back)
            if back_text is None and not cancelled:
                back_text = await _day_move_back(db, day["id"], row["playerId"], row)
            lines.append(
                {
                    "whenText": format_session_range(day["startsAt"], day["endsAt"], row["timezone"]),
                    "place": row["place"],
                    "playersText": first_name(row["playerName"] or ""),
                    "amountCents": share,
                    "lateFeeCents": kept.get(day["id"], 0),
                    "lateBilled": late_billed,
                    "cancelled": cancelled,
                    "billed": bool(row["billedDayIds"]) or late_billed or not (cancelled or left_free),
                    "backText": back_text,
                }
            )
        total += gross
    return lines, total


async def _card_fee(db: Db, order: OrderRow, ids: list[str]) -> int | None:
    if not ids:
        return None
    sql = repo.BOOKING_PAYMENTS if order["kind"] == "booking" else repo.REG_PAYMENTS
    total = 0
    for pay in await db.query(sql, [ids]):
        if pay["status"] in _FEE_PAID:
            total += pay["feeCents"]
    return total if total > 0 else None


async def _received(db: Db, order: OrderRow, ids: list[str]) -> list[tuple[Any, str]]:
    if not ids:
        return []
    if order["kind"] == "booking":
        card = [(row["at"], "card") for row in await db.query(repo.BOOKING_CARD_PAID, [ids])]
        outside = [(row["at"], row["method"]) for row in await db.query(repo.BOOKING_OUTSIDE_PAID, [ids])]
    else:
        card = [(row["at"], "card") for row in await db.query(repo.REG_CARD_PAID, [ids])]
        outside = [(row["at"], row["method"]) for row in await db.query(repo.REG_OUTSIDE_PAID, [ids])]
    return sorted([*card, *outside], key=lambda received: str(received[0]))


async def _method(db: Db, order: OrderRow, rows: list[dict[str, Any]], ids: list[str]) -> str | None:
    received = await _received(db, order, ids)
    if received:
        return received[-1][1]
    return order["payMethod"] or next((row["payMethod"] for row in rows if row["payMethod"]), None)


def _due_at(order: OrderRow, row: dict[str, Any]) -> datetime:
    if order["kind"] == "booking" and (row["paymentStatus"] == "failed" or row["failedAt"] is not None):
        return row["dueAt"]
    return due_day(row["dueAt"], row["owedSince"], row["timezone"], row["startsAt"] if row["payMethod"] == "cash" else None)


async def _date_text(db: Db, order: OrderRow, rows: list[dict[str, Any]], ids: list[str], zone: str, status: str, open_ids: set[str]) -> str:
    received = await _received(db, order, ids)
    if status == "paid":
        if received:
            return _day_text(received[-1][0], zone)
        earliest = await _earliest_line_day(db, order, rows)
        return _day_text(earliest, zone) if earliest is not None else ""
    due = sorted(_due_at(order, row) for row in rows if row["id"] in open_ids and row["dueAt"] is not None)
    if due:
        return _day_text(due[0], zone)
    earliest = await _earliest_line_day(db, order, rows)
    return _day_text(earliest, zone) if earliest is not None else ""


async def _earliest_line_day(db: Db, order: OrderRow, rows: list[dict[str, Any]]) -> Any | None:
    starts = [row["startsAt"] for row in rows if order["kind"] == "booking" and row["startsAt"]]
    if order["kind"] == "event":
        for row in rows:
            full = row["billedDayIds"] or row["optionDayIds"] or []
            for day in await db.query(repo.ORDER_DAYS, [full, row["billedDayStarts"] or []]):
                starts.append(day["startsAt"])
    return min(starts, key=str) if starts else None


async def read_order_payment(db: Db, actor: Actor, order_id: str) -> OrderPayment:
    order = await _read_order(db, actor, order_id)
    rows = await db.query(repo.ORDER_BOOKINGS if order["kind"] == "booking" else repo.ORDER_REGS, [order_id])
    if not rows:
        raise fail.not_found("Booking" if order["kind"] == "booking" else "Sign-up")
    ids = [row["id"] for row in rows]
    parties = await _parties(db, order)
    states, left_to_pay, open_ids = await _open_positions(db, order, ids)
    status, order_status = _status_of(states)
    received = await _received_cents(db, order, ids)
    lines, amount_cents = await _booking_lines(db, rows, received) if order["kind"] == "booking" else await _reg_lines(db, rows, received)
    if status == "paid":
        amount_cents = sum(received.values()) or amount_cents
    zone = rows[0]["timezone"]
    method = await _method(db, order, rows, ids)
    names = each_person((row["playerId"], row["playerName"]) for row in rows if row["playerName"])
    people = group_people([(row["playerId"] or row["playerName"], row["playerName"], row["isKid"]) for row in rows])
    if status != "paid":
        kept = [row for row in rows if row["id"] in open_ids] or rows
        names = each_person((row["playerId"], row["playerName"]) for row in kept if row["playerName"])
        people = group_people([(row["playerId"] or row["playerName"], row["playerName"], row["isKid"]) for row in kept])
    registration = order["kind"] == "event"
    lead = rows[0]["eventTitle"] if registration else rows[0]["offeringTitle"]
    return {
        "title": group_title(lead, "registration" if registration else "booking", True, people, registration),
        "amountCents": amount_cents,
        "dateText": await _date_text(db, order, rows, ids, zone, status, open_ids),
        "method": method,
        "status": status,
        "fromName": parties["payerName"],
        "toName": parties["coachName"],
        "players": names,
        "playersText": players_text(names),
        "cardFeeCents": await _card_fee(db, order, ids),
        "lines": lines,
        "lateFeeCents": sum(line["lateFeeCents"] for line in lines),
        "leftToPayCents": left_to_pay,
        "orderStatus": order_status,
        "providerId": order["providerId"],
        "eventId": rows[0]["eventId"] if registration else None,
        "eventKind": _event_kind(registration, rows[0]),
        "messageTarget": {"kind": "registration" if registration else "booking", "id": rows[0]["id"]},
    }
