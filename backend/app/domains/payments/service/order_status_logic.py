from __future__ import annotations

from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.bookings.service.owed import MANUAL_GAP_MS, can_remind, pay_window_open
from app.domains.events.service.events import camp_day_view_path
from app.domains.payments.service.order_payment_snapshot import order_payment_snapshot
from app.domains.payments.service.paid_fix import mark_paid_ways_for, outside_methods
from app.domains.payments.types import ActionKey, StatusAction, StatusActionFull
from app.shared.action_request import action_request
from app.shared.fees import card_fee_now
from app.shared.format import format_money, lesson_what, mark_paid_confirm
from app.shared.pay_methods import method_label
from app.shared.wording import LEDGER_COPY, PAY_COPY

if TYPE_CHECKING:
    from app.domains.payments.types import OutsideMethod, PendingMember, StatusDestination, StatusLabel


def day_start(first_day: str | None) -> datetime:
    day_text = first_day or "1970-01-01"
    year, month, day = (int(x) for x in day_text.split("-"))
    return datetime(year, month, day, tzinfo=UTC)


def pay_later(m: PendingMember) -> bool:
    return m["method"] == "card" and m["cardTiming"] in ("after_session", "day_before")


def member_cents(m: PendingMember) -> int:
    if m["role"] == "receive":
        return m["sentCents"] if m["state"] == "sent" and m["sentCents"] is not None else m["baseCents"]
    if m["state"] == "held":
        return m["heldCents"]
    if m["state"] == "sent":
        return m["sentCents"] if m["sentCents"] is not None else m["baseCents"]
    if m["method"] != "card":
        return m["baseCents"]
    fee = (
        card_fee_now(m["baseCents"], {"priceCents": m["priceCents"], "feeShareCents": m["feeShareCents"]})
        if m["kind"] == "booking"
        else card_fee_now(m["baseCents"])
    )
    return m["baseCents"] + fee


def _card_trouble(m: PendingMember) -> bool:
    return m["paymentStatus"] == "failed" or (m["method"] == "card" and m["startsAt"] is not None and clock.ms(m["startsAt"]) <= clock.ms(clock.business_now()))


def _can_remind_now(m: PendingMember) -> bool:
    if m["kind"] == "booking":
        if not m["startsAt"] or not m["endsAt"] or m["cancelWindowHours"] is None:
            return False
        return pay_window_open(
            {
                "startsAt": m["startsAt"],
                "endsAt": m["endsAt"],
                "paymentStatus": m["paymentStatus"],
                "status": m["bookingStatus"],
                "cancelWindowHours": m["cancelWindowHours"],
                "payMethod": m["method"],
                "cardTiming": m["cardTiming"],
            }
        ) and can_remind({"lastRemindedAt": m["lastRemindedAt"], "playerOwes": m["playerOwes"]})
    return m["lastRemindedAt"] is None or clock.ms(clock.now()) - clock.ms(m["lastRemindedAt"]) >= MANUAL_GAP_MS


def _confined_to(group: list[PendingMember], whole: bool, order_live: int) -> bool:
    return whole or not group[0]["orderId"] or order_live == 1


def _method_change_options(lead: PendingMember, whole: bool) -> list[OutsideMethod]:
    if whole or lead["orderId"] or lead["kind"] != "booking" or lead["state"] == "sent" or not lead["method"] or lead["method"] == "card":
        return []
    if lead["bookingStatus"] not in ("confirmed", "attended", "no_show", "late_cancelled"):
        return []
    if lead["method"] in lead["accepted"] or lead["paymentStatus"] not in ("due", "failed") or lead["baseCents"] <= 0:
        return []
    return outside_methods(lead["accepted"])


def _offer(key: ActionKey, command: str, target: dict[str, str], **extra: Any) -> StatusActionFull:
    return StatusActionFull(key=key, command=command, input=target, request=action_request(command, target), **extra)


def _held_actions_of(group: list[PendingMember], whole: bool) -> list[StatusAction]:
    lead = group[0]
    if lead["role"] != "pay" or whole or len(group) != 1 or lead["orderId"]:
        return []
    target = {"bookingId": lead["id"]} if lead["kind"] == "booking" else {"registrationId": lead["id"]}
    checkout = "bookings.checkout" if lead["kind"] == "booking" else "events.checkout"
    out: list[StatusAction] = [_offer("checkout", checkout, target)]
    if lead["bookedByViewer"]:
        out.append(_offer("letGo", "checkout.letGo", target))
    return out


def actions_of(group: list[PendingMember], whole: bool, order_live: int, money: bool, shared: bool, amount_cents: int) -> list[StatusAction]:
    lead = group[0]
    if lead["kind"] == "purchase":
        if lead["role"] != "receive":
            return []
        target = {"purchaseId": lead["id"]}
        return [
            _offer("gotIt", "packages.markPaid", target, confirm=mark_paid_confirm(lead["player"], member_cents(lead), lead["title"])),
            _offer("notReceived", "packages.markNotReceived", target, confirm=fill(PAY_COPY["notReceivedConfirm"], player=lead["player"])),
        ]
    if money and not whole and shared:
        return []
    if lead["state"] == "held":
        return _held_actions_of(group, whole)
    if not _confined_to(group, whole, order_live):
        return []
    order_key = lead["orderId"] if whole else None
    target = {"orderId": order_key} if order_key is not None else ({"bookingId": lead["id"]} if lead["kind"] == "booking" else {"registrationId": lead["id"]})
    ns = "orders" if order_key is not None else ("bookings" if lead["kind"] == "booking" else "events")
    out: list[StatusAction] = []
    if lead["role"] == "pay":
        if lead["state"] == "sent":
            return []
        if whole and not all(m["orderPayer"] for m in group):
            return []
        pay_command = f"{ns}.payByCard" if whole else f"{ns}.payBalance"
        if all(m["cardOk"] for m in group):
            out.append(_offer("pay", pay_command, target))
        ways = [v for v in group[0]["sentWays"] if all(v in m["sentWays"] for m in group)]
        if ways:
            out.append(_offer("iPaid", f"{ns}.markSent", target, methods=ways))
        change_to = _method_change_options(lead, whole)
        if change_to:
            out.append(_offer("changeMethod", "bookings.changeMethod", target, methods=list(change_to)))
        return out
    ways = _common_paid_ways(group)
    if ways and (not whole or lead["state"] == "sent" or (money and all(m["baseCents"] > 0 for m in group))):
        default_method = next((w for w in ways if w == (lead["sentMethod"] if lead["sentMethod"] is not None else lead["method"])), None)
        pinned = money and whole
        claimed_cents = sum(member_cents(m) for m in group)
        if pinned and (lead["state"] != "sent" or amount_cents != claimed_cents):
            confirm: str | None = f"Mark the whole order paid ({format_money(amount_cents)})?"
        elif lead["state"] == "sent" or whole:
            confirm = None
        else:
            confirm = mark_paid_confirm(
                lead["player"],
                member_cents(lead),
                lesson_what(lead["title"], lead["startsAt"], lead["providerZone"]) if lead["kind"] == "booking" and lead["startsAt"] else lead["eventTitle"],
            )
        if pinned:
            assert order_key is not None
            action_input = {**target, "ledgerSnapshot": order_payment_snapshot(order_key, amount_cents, [m["id"] for m in group])}
        else:
            action_input = target
        mark_paid = f"{ns}.markPaid"
        if lead["state"] == "sent":
            out.append(_offer("gotIt", mark_paid, action_input, confirm=confirm))
        else:
            out.append(_offer("gotIt", mark_paid, action_input, methods=ways, defaultMethod=default_method, confirm=confirm))
    if (whole and money and all(not m["early"] and m["baseCents"] > 0 and _can_remind_now(m) for m in group)) or (
        not whole and not lead["orderId"] and not lead["early"] and _can_remind_now(lead)
    ):
        out.append(_offer("remind", "money.remind", target))
    return out


def _common_paid_ways(group: list[PendingMember]) -> list[str]:
    first_ways = mark_paid_ways_for(group[0]["accepted"], _card_trouble(group[0]))
    return [w for w in first_ways if all(w in mark_paid_ways_for(m["accepted"], _card_trouble(m)) for m in group)]


async def destination_of(db: Db, group: list[PendingMember], whole: bool, order_live: int) -> StatusDestination | None:
    lead = group[0]
    if lead["state"] == "held":
        return None

    async def event_path(event_id: str, fallback: str) -> str:
        return await camp_day_view_path(db, event_id, clock.business_now()) or fallback

    if whole:
        if lead["role"] != "receive":
            return None
        if lead["kind"] == "booking":
            session_id = lead["sessionId"]
            return {"kind": "lesson", "path": f"/sessions/{session_id}"} if session_id and all(m["sessionId"] == session_id for m in group) else None
        event_id = lead["eventId"]
        return (
            {"kind": "event", "path": await event_path(event_id, f"/events/{event_id}")} if event_id and all(m["eventId"] == event_id for m in group) else None
        )
    if not _confined_to(group, whole, order_live):
        return None
    if lead["role"] == "pay":
        return {"kind": "lesson", "path": f"/b/{lead['id']}"} if lead["kind"] == "booking" else {"kind": "event", "path": f"/r/{lead['id']}"}
    if lead["kind"] == "booking":
        session_id = lead["sessionId"]
        return {"kind": "lesson", "path": f"/sessions/{session_id}"} if session_id else None
    event_id = lead["eventId"]
    return {"kind": "event", "path": await event_path(event_id, f"/events/{event_id}")} if event_id else None


def order_status_label(i: StatusLabel) -> str:
    if i["side"] == "pay":
        return fill(LEDGER_COPY["iSent"], amount=format_money(i["amountCents"]), person=i["person"]) if i["state"] == "sent" else LEDGER_COPY["toPay"]
    return fill(LEDGER_COPY["sentWaiting"], method=method_label(i["method"] or "venmo")) if i["state"] == "sent" else LEDGER_COPY["waitingForPayment"]
