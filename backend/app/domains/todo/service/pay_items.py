from __future__ import annotations

from typing import Any

from app.domains.calendar.types import Action
from app.domains.payments.types import ToPayItem
from app.domains.todo.service.card_parts import ActionData, T, open_, run
from app.shared.action_request import ADDRESSES
from app.shared.wording import HOLD_COPY


def _sent_action(command: str, data: ActionData, method: str | None, cents: int, ways: list[str]) -> Action:
    body: dict[str, Any] = {"seenAmountCents": cents}
    if method is not None:
        body["method"] = method
    return {
        "key": "iPaid",
        "label": "I paid",
        "style": "secondary",
        "command": command,
        "input": {**data, "method": method} if method is not None else dict(data),
        "request": {
            "method": "POST",
            "path": ADDRESSES[command][1].format_map(data),
            "body": body,
        },
        "path": None,
        "confirm": None,
        "methods": ways,
        "defaultMethod": method,
    }


def _held_checkout(item: ToPayItem) -> tuple[str, ActionData]:
    if item["registrationId"]:
        return "events.checkout", {"registrationId": item["registrationId"]}
    return "bookings.checkout", {"bookingId": item["bookingId"] or ""}


def pay_actions(item: ToPayItem) -> list[Action]:
    pay: tuple[str, ActionData]
    sent: tuple[str, ActionData]
    if item["orderId"]:
        pay = ("orders.payByCard", {"orderId": item["orderId"]})
        sent = ("orders.markSent", {"orderId": item["orderId"]})
    elif item["registrationId"]:
        pay = ("events.payBalance", {"registrationId": item["registrationId"]})
        sent = ("events.markSent", {"registrationId": item["registrationId"]})
    else:
        pay = ("bookings.payBalance", {"bookingId": item["bookingId"] or ""})
        sent = ("bookings.markSent", {"bookingId": item["bookingId"] or ""})
    if item["held"]:
        command, data = _held_checkout(item)
        return [run("pay", HOLD_COPY["saveCard"] if item["cardSetup"] else T["pay_"], command, data)]
    pay_button = run("pay", T["pay_"], *pay) if item["method"] == "card" else open_("pay", T["pay_"], item["link"])
    ways = [m for m in ("venmo", "zelle") if m in (item["acceptedMethods"] or [])]
    if ways and item["method"] in ("venmo", "zelle"):
        command, data = sent
        picked = item["method"] if item["method"] in ways else (ways[0] if len(ways) == 1 else None)
        return [pay_button, _sent_action(command, data, picked, item["amountCents"], ways)]
    if item["method"] is None or item["method"] == "cash":
        command, data = sent
        if ways:
            return [pay_button, _sent_action(command, data, ways[0] if len(ways) == 1 else None, item["amountCents"], ways)]
    return [pay_button]
