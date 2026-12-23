from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one
from app.domains.events.repo import signups as repo
from app.domains.events.repo import views as views_repo
from app.domains.events.service import events as events_svc
from app.domains.events.service import moving as moving_svc
from app.domains.events.service import pairing as pairing_svc
from app.domains.events.service import refunds as refunds_svc
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service import sent as sent_svc
from app.domains.events.service import views as views_svc
from app.domains.events.service.signups.records import registration_access
from app.domains.payments.service import claim_checks, direct, holds, order_status, orders, refunds_due
from app.shared import events_format as fmt
from app.shared import format as money
from app.shared import time as time_lib
from app.shared.fees import card_quote
from app.shared.names import first_name
from app.shared.wording import PAY_COPY, TO_PAY_COPY

if TYPE_CHECKING:
    from app.core.clock import Instant
    from app.domains.accounts.types import Actor
    from app.domains.events.types import (
        DetailHeadline,
        DetailLookups,
        EventDayView,
        EventRow,
        OrderOwed,
        RegistrationAccess,
        RegistrationDetail,
        RegistrationRow,
        RegistrationView,
    )
    from app.domains.payments.types import HeldNotice, RefundViews

CLOSED_STATUSES = ("cancelled", "withdrawn", "expired", "declined")


def headline_for(r: RegistrationView, organizer: str, paid_cents: int = 0, body: str | None = None) -> DetailHeadline:
    if r["status"] == "confirmed":
        if r["paymentStatus"] == "due":
            title = f"Signed up · pay {organizer}"
        elif r["paymentStatus"] == "paid" and paid_cents > 0:
            title = text.fill(PAY_COPY["signedUpPaid"], amount=money.format_money(paid_cents))
        else:
            title = "You’re signed up"
        return {"body": body, "title": title, "tone": "warning" if r["paymentStatus"] in ("due", "failed") else "success"}
    if r["status"] == "held":
        return {"title": "Finish paying to keep the spot", "tone": "warning"}
    if r["status"] == "offered":
        return {"title": "A spot opened: take it", "tone": "warning"}
    if r["status"] == "waitlisted":
        return {"title": "On the waitlist · Nothing is charged unless a spot opens", "tone": "muted"}
    if r["status"] == "withdrawn":
        return {"title": "Withdrawn", "tone": "danger"}
    if r["status"] == "expired":
        return {"title": "Spot released", "tone": "muted"}
    return {"title": "Cancelled", "tone": "muted"}


def pay_when_text(method: str | None, failed: bool, owed_cents: int, first_starts_at: Instant, event: EventRow) -> str:
    if method == "cash" and not failed:
        day = time_lib.format_date_time(first_starts_at, event["timezone"], {"weekday": None, "hour": None, "minute": None})
        if clock.ms(first_starts_at) > clock.ms(clock.business_now()):
            return text.fill(TO_PAY_COPY["bringCashOn"], amount=money.format_money(owed_cents), when=day)
        return text.fill(TO_PAY_COPY["wasDue"], when=day)
    due = first_starts_at - timedelta(days=event["refundFullDaysBefore"])
    day = time_lib.format_date_time(due, event["timezone"], {"hour": None, "minute": None})
    if clock.ms(due) > clock.ms(clock.business_now()):
        return text.fill(TO_PAY_COPY["payBy"], when=day)
    return text.fill(TO_PAY_COPY["wasDue"], when=day)


async def registration_player_photo(db: Db, viewer_user_id: str, creator_provider_id: str, registration_id: str, access: RegistrationAccess) -> str | None:
    r = await maybe_one(db, repo.PLAYER_PHOTO_SQL, [registration_id, viewer_user_id])
    if not r or not r["photo"]:
        return None
    if access == "owner" and r["mine"]:
        return r["photo"]
    if access == "host" and r["consent"]:
        gated = await maybe_one(db, repo.HOST_PLAYER_PHOTO_SQL, [registration_id, creator_provider_id])
        return gated["photo"] if gated else None
    return None


async def registration_partner_photo(db: Db, viewer_user_id: str, creator_provider_id: str, registration_id: str, access: RegistrationAccess) -> str | None:
    r = await maybe_one(db, repo.PARTNER_PHOTO_SQL, [registration_id, viewer_user_id])
    if not r or not r["photo"]:
        return None
    if access == "owner" and r["mine"]:
        return r["photo"]
    if access == "host":
        gated = await maybe_one(db, repo.HOST_PARTNER_PHOTO_SQL, [registration_id, creator_provider_id])
        return gated["photo"] if gated and gated["consent"] else None
    return None


async def registration_order_owed(db: Db, registration_id: str) -> OrderOwed | None:
    siblings = await db.query(repo.ORDER_SIBLINGS_SQL, [registration_id])
    owing = []
    for sib in siblings:
        row = await records_svc.get_registration(db, sib["id"])
        cents = refunds_svc.registration_owed(row) if row else 0
        if row and cents > 0 and not row["sentAt"]:
            owing.append({"cents": cents, "name": row["playerName"]})
    if len(owing) > 1:
        return {"cents": sum(o["cents"] for o in owing), "players": orders.players_text([o["name"] for o in owing])}
    return None


async def registration_detail(db: Db, actor: Actor, registration_id: str, token: str | None, event: EventRow) -> RegistrationDetail:
    access = await registration_access(db, actor, registration_id, token)
    rows = await db.query(views_repo.REGISTRATION_SELECT_SQL, [registration_id])
    registration = rows[0]
    reg = await records_svc.get_registration(db, registration_id)
    assert reg is not None
    days = [d for d in await views_svc.list_days(db, event["id"]) if d["id"] in reg["dayIds"]]
    look = await _detail_lookups(db, event, registration_id, reg, days, access)
    return await _detail_view(db, actor, event, access, ViewedRegistration(registration, reg, registration_id, days, look))


async def _detail_lookups(
    db: Db, event: EventRow, registration_id: str, reg: RegistrationRow, days: list[EventDayView], access: RegistrationAccess
) -> DetailLookups:
    span = await events_svc.event_span(db, event["id"])
    pending = await maybe_one(db, repo.PENDING_PAYMENT_SQL, [registration_id]) is not None
    refunded = await maybe_one(db, repo.REFUNDED_SUM_SQL, [registration_id])
    owed = refunds_svc.registration_owed(reg)
    pair = await maybe_one(db, repo.DOUBLES_PAIR_SQL, [registration_id])
    takes_cards = await maybe_one(db, repo.TAKES_CARDS_SQL, [event["creatorProviderId"]])
    if access == "owner":
        refunds = await refunds_due.refunds_for(
            db, {"registrationId": registration_id}, {"playerName": reg["playerName"], "payeeName": event["creatorName"], "timeZone": event["timezone"]}
        )
    else:
        refunds: RefundViews = {"refundDirect": None, "refundSent": None}
    paid = await maybe_one(db, repo.PAID_SUM_SQL, [registration_id])
    together = await registration_order_owed(db, registration_id) if access == "owner" and owed > 0 and not reg["sentAt"] else None
    owed_now = together["cents"] if together else owed
    can_pay_balance = (
        owed > 0 and bool(takes_cards and takes_cards["ok"]) and "card" in event["methods"] and access == "owner" and not direct.sent_claim_of(reg)
    )
    order_row = await maybe_one(db, repo.REGISTRATION_ORDER_ID_SQL, [registration_id])
    order_id = order_row["orderId"] if order_row else None
    hold: HeldNotice | None = None
    if access == "owner" and reg["status"] == "held":
        until_row = await maybe_one(db, repo.HOLD_UNTIL_SQL, [registration_id])
        until = until_row["until"] if until_row else None
        self_booked = await maybe_one(db, repo.SELF_BOOKED_SQL, [registration_id])
        hold = await holds.held_for(
            db,
            "registration_id",
            registration_id,
            until,
            event["timezone"],
            None if (self_booked and self_booked["self"]) else first_name(reg["playerName"]),
            clock.ms(clock.business_now()),
        )
    pay_body = (
        pay_when_text(reg["payMethod"], reg["paymentStatus"] == "failed", owed, span["firstStartsAt"], event)
        if owed > 0 and not direct.sent_claim_of(reg) and span and span["firstStartsAt"]
        else None
    )
    future = any(d["status"] == "scheduled" and clock.ms(d["endsAt"]) > clock.ms(clock.business_now()) for d in days)
    return {
        "span": span,
        "pending": pending,
        "refunded": refunded,
        "owed": owed,
        "pair": pair,
        "refunds": refunds,
        "paid": paid,
        "together": together,
        "owed_now": owed_now,
        "can_pay_balance": can_pay_balance,
        "order_id": order_id,
        "hold": hold,
        "pay_body": pay_body,
        "future": future,
    }


@dataclass
class ViewedRegistration:
    registration: RegistrationView
    reg: RegistrationRow
    registration_id: str
    days: list[EventDayView]
    look: DetailLookups


async def _detail_view(db: Db, actor: Actor, event: EventRow, access: RegistrationAccess, viewed: ViewedRegistration) -> RegistrationDetail:
    registration, reg, registration_id, days, look = viewed.registration, viewed.reg, viewed.registration_id, viewed.days, viewed.look
    span, owed, pair = look["span"], look["owed"], look["pair"]
    paid, together = look["paid"], look["together"]
    live = [d["date"] for d in days if d["status"] == "scheduled"]
    group_line = " · ".join(x for x in [event["title"], registration["optionLabel"], fmt.event_date_range(live[0], live[-1]) if live else None] if x)
    return {
        "order": await orders.order_summary(db, look["order_id"]),
        "registration": registration,
        "event": await views_svc.to_event_view(db, event),
        "hosts": await views_svc.public_hosts(db, event["id"]),
        "days": days,
        "photoConsent": reg["photoConsent"],
        "access": access,
        "orderStatus": await order_status.order_status_for(
            db,
            actor,
            {"kind": "registration", "id": registration_id},
            "pay" if access == "owner" else "receive",
        ),
        "hold": look["hold"],
        "pendingPayment": look["pending"],
        "refundedCents": look["refunded"]["n"] if look["refunded"] else 0,
        "balanceDueCents": direct.unclaimed(owed, direct.sent_claim_of(reg)),
        "canPayBalance": look["can_pay_balance"],
        "refundDirect": look["refunds"]["refundDirect"],
        "refundSent": look["refunds"]["refundSent"],
        "paidCents": paid["n"] if paid else 0,
        "payByCard": card_quote(look["owed_now"]) if look["can_pay_balance"] else None,
        "howToPay": await sent_svc.registration_how_to_pay(
            db, event, {**reg, "playerName": together["players"]} if together else reg, together["cents"] if together else None
        )
        if access == "owner"
        else None,
        "cancelTerms": refunds_svc.cancel_terms_for(
            reg,
            event,
            span["firstStartsAt"] if span else None,
        )
        if access == "owner"
        else None,
        "movedTo": await moving_svc.moved_to(db, registration_id) if reg["status"] == "cancelled" else None,
        "headline": headline_for(registration, event["creatorName"], paid["n"] if paid else 0, look["pay_body"]),
        "groupLine": group_line,
        "claimState": await claim_checks.claim_state_for(db, {"registrationId": registration_id}) if access == "owner" else None,
        "calendarUrl": None if reg["status"] in CLOSED_STATUSES or not look["future"] else f"/api/registrations/{registration_id}/calendar",
        "notice": None,
        "partnerLink": pairing_svc.partner_link_for(pair) if access == "owner" and pair else None,
        "partnerName": pair["partnerName"] if pair else None,
        "lookingForPartner": pair["lookingForPartner"] if pair else False,
        "playerPhotoUrl": await registration_player_photo(db, actor["userId"], event["creatorProviderId"], registration_id, access),
        "partnerPhotoUrl": await registration_partner_photo(db, actor["userId"], event["creatorProviderId"], registration_id, access),
    }
