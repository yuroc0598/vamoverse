from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.payments.types import StatusScope

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.ids import new_id
from app.core.text import fill
from app.domains.bookings.service.links import booking_path
from app.domains.bookings.service.orders import lock_booking_order
from app.domains.bookings.service.owed import MANUAL_GAP_MS, remind_now, reminded_today_error
from app.domains.events.service.events import get_event_row
from app.domains.events.service.links import registration_path
from app.domains.events.service.reminders import remind_registration
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.repo.order_reminder import (
    COACH_NAME_SQL,
    FIRST_EVENT_SQL,
    ORDER_LOCK_SQL,
    remind_insert_sql,
)
from app.domains.payments.service.order_status import pending_groups
from app.domains.payments.service.orders import get_order, order_items, players_text
from app.domains.payments.types import OrderRow, ReminderSent
from app.shared.format import format_money
from app.shared.wording import PAYMENT_REMINDER_COPY


async def remind_to_pay(actor: Actor, order_id: str | None = None, booking_id: str | None = None, registration_id: str | None = None) -> ReminderSent:
    provider_id = actor["providerId"]
    assert provider_id is not None
    async with tx() as t:
        if order_id is not None:
            return await remind_order(t, actor, order_id)
        if booking_id is not None:
            return ReminderSent(**await remind_now(t, provider_id, booking_id, actor["userId"]))
        assert registration_id is not None
        return ReminderSent(**await remind_registration(t, provider_id, registration_id, actor["userId"]))


async def remind_order(t: Db, actor: Actor, order_id: str) -> ReminderSent:
    order: OrderRow | None = await get_order(t, order_id)
    if not order or order["providerId"] != actor["providerId"]:
        raise fail.not_found("Order")
    if order["kind"] == "booking":
        bookings = (await lock_booking_order(t, order_id))["bookings"]
        scope: StatusScope = {"bookingIds": [b["id"] for b in bookings]}
    else:
        first = await maybe_one(t, FIRST_EVENT_SQL, [order_id])
        if not first:
            raise fail.not_found("Order")
        event = await get_event_row(t, first["eventId"], for_update=True)
        if event is None or event["creatorProviderId"] != actor["providerId"]:
            raise fail.not_found("Order")
        items = await order_items(t, order)
        await t.query(ORDER_LOCK_SQL, [order_id])
        scope = {"registrationIds": [item["id"] for item in items]}
    groups = (await pending_groups(t, actor, scope, early=True))["groups"]
    group = next((g for g in groups if g["status"]["scope"] == "order" and g["status"]["side"] == "receive" and g["status"]["ref"] == order_id), None)
    if not group:
        raise fail.conflict("There is no payment to remind this family about.", {"reason": "nothing_owed"})
    if any(m["early"] for m in group["members"]):
        raise fail.conflict(PAYMENT_REMINDER_COPY["notYet"], {"reason": "not_started"})
    if not any(a["key"] == "remind" and a["request"]["body"].get("orderId") == order_id for a in group["actions"]):
        reminded = [m["lastRemindedAt"] for m in group["members"] if m["lastRemindedAt"] is not None]
        reminded.sort(key=lambda at: clock.ms(at), reverse=True)
        recent = reminded[0] if reminded else None
        if recent is not None and clock.ms(clock.now()) - clock.ms(recent) < MANUAL_GAP_MS:
            raise reminded_today_error(recent, group["members"][0]["timezone"])
        raise fail.conflict("There is no payment to remind this family about.", {"reason": "nothing_owed"})
    lead = group["members"][0]
    coach = await maybe_one(t, COACH_NAME_SQL, [actor["providerId"]])
    reminder_id = new_id("prm")
    col = "booking_id" if lead["kind"] == "booking" else "registration_id"
    inserted = await t.query(
        remind_insert_sql(col),
        [[reminder_id if i == 0 else new_id("prm") for i in range(len(group["members"]))], [m["id"] for m in group["members"]], actor["userId"]],
    )
    sent_at = inserted[0]["sentAt"]
    check = f" {fill(PAYMENT_REMINDER_COPY['checkPayment'], coach=coach['name'] if coach else '')}" if group["status"]["state"] == "sent" else ""
    await enqueue(
        t,
        {
            "userId": order["payerUserId"],
            "kind": "payment.reminder",
            "title": fill(PAYMENT_REMINDER_COPY["title"], title=lead["eventTitle"] if lead["eventTitle"] is not None else lead["title"], date=lead["whenText"]),
            "body": f"{players_text([m['player'] for m in group['members']])} · {format_money(group['status']['amountCents'])}.{check}",
            "link": booking_path(lead["id"]) if lead["kind"] == "booking" else registration_path(lead["id"]),
            "dedupeKey": f"order.remind:{reminder_id}",
        },
    )
    return {"remindedAt": sent_at, "nextAllowedAt": clock.from_ms(clock.ms(sent_at) + MANUAL_GAP_MS)}
