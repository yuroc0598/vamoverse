from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, dry_run, maybe_one
from app.domains.bookings.service.cancel_words import cancelled_refund_body
from app.domains.events.repo import signups as repo
from app.domains.events.repo import views as views_repo
from app.domains.events.repo import withdrawals as cancel_repo
from app.domains.events.service import cancel_quote as cancel_quote_svc
from app.domains.events.service import events as events_svc
from app.domains.events.service import group_line as group_line_svc
from app.domains.events.service import moving as moving_svc
from app.domains.events.service import pairing as pairing_svc
from app.domains.events.service import parts as parts_svc
from app.domains.events.service import refunds as refunds_svc
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service import sent as sent_svc
from app.domains.events.service import views as views_svc
from app.domains.events.service.signups.records import registration_access
from app.domains.events.service.waitlist import can_join_again
from app.domains.payments.service import claim_checks, direct, holds, order_status, orders, refunds_due, stopped
from app.domains.payments.service.purposes import get_payment_purpose
from app.shared import events_format as fmt
from app.shared import format as money
from app.shared import time as time_lib
from app.shared.fees import card_quote
from app.shared.names import first_name
from app.shared.wording import PAY_COPY, TO_PAY_COPY

if TYPE_CHECKING:
    from app.core.clock import Instant
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import CancelBack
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
        SignupCancelQuote,
    )
    from app.domains.payments.types import HeldNotice, RefundViews

CLOSED_STATUSES = ("cancelled", "withdrawn", "expired", "declined")


def headline_for(
    r: RegistrationView, organizer: str, paid_cents: int = 0, body: str | None = None, refund_body: str | None = None, no_days: str | None = None
) -> DetailHeadline:
    if no_days and r["status"] in ("confirmed", "held", "offered", "waitlisted", "expired"):
        return {"title": no_days, "tone": "muted", "body": "Nothing was booked or charged." if r["status"] != "confirmed" else None}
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
    if r["status"] == "invited":
        asked = f"{first_name(organizer)} invited {first_name(r['playerName'])}"
        return {"title": asked if r["waitlistedAt"] is None else "A spot opened: take it", "tone": "warning", "body": body}
    if r["status"] == "declined":
        return {"title": "Invite declined", "tone": "muted"}
    return {"title": "Cancelled", "tone": "muted", "body": refund_body}


def pay_when_text(method: str | None, failed: bool, owed_cents: int, first_starts_at: Instant, due_at: Instant, event: EventRow) -> str:
    if method == "cash" and not failed:
        day = time_lib.format_date_time(first_starts_at, event["timezone"], {"weekday": None, "hour": None, "minute": None})
        if clock.ms(first_starts_at) > clock.ms(clock.business_now()):
            return text.fill(TO_PAY_COPY["bringCashOn"], amount=money.format_money(owed_cents), when=day)
        return text.fill(TO_PAY_COPY["wasDue"], when=day)
    day = time_lib.format_date_time(due_at, event["timezone"], {"hour": None, "minute": None})
    if clock.ms(due_at) > clock.ms(clock.business_now()):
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
            owing.append({"id": row["id"], "cents": cents, "name": row["playerName"]})
    if len(owing) > 1:
        return {"cents": sum(o["cents"] for o in owing), "players": orders.players_text([o["name"] for o in owing]), "ids": [o["id"] for o in owing]}
    return None


async def registration_order_reported(db: Db, registration_id: str) -> OrderOwed | None:
    siblings = await db.query(repo.ORDER_SIBLINGS_SQL, [registration_id])
    sent = []
    for sib in siblings:
        row = await records_svc.get_registration(db, sib["id"])
        claim = direct.sent_claim_of(row) if row else None
        if row and row["status"] in ("held", "confirmed", "offered") and claim and claim["amountCents"] > 0:
            sent.append(
                {
                    "id": row["id"],
                    "cents": claim["amountCents"],
                    "back": claim["backCents"],
                    "name": row["playerName"],
                    "owed": refunds_svc.registration_owed(row),
                }
            )
    if len(sent) > 1:
        return {
            "cents": sum(o["cents"] for o in sent),
            "players": orders.players_text([o["name"] for o in sent]),
            "ids": [o["id"] for o in sent],
            "backCents": sum(o["back"] for o in sent),
            "owedCents": sum(o["owed"] for o in sent),
        }
    return None


def _balance_due_cents(owed: int, reg: RegistrationRow, together: OrderOwed | None) -> int:
    if together is None:
        return direct.unclaimed(owed, direct.sent_claim_of(reg))
    if reg["sentAt"]:
        return max(0, together.get("owedCents", 0) - max(0, together["cents"] - together.get("backCents", 0)))
    return together["cents"]


async def registration_detail(db: Db, actor: Actor, registration_id: str, token: str | None, event: EventRow) -> RegistrationDetail:
    access = await registration_access(db, actor, registration_id, token)
    rows = await db.query(views_repo.REGISTRATION_SELECT_SQL, [registration_id])
    registration = rows[0]
    reg = await records_svc.get_registration(db, registration_id)
    assert reg is not None
    days = [d for d in await views_svc.list_days(db, event["id"]) if d["id"] in reg["dayIds"]]
    look = await _detail_lookups(db, event, registration_id, reg, days, access)
    return await _detail_view(db, actor, event, access, ViewedRegistration(registration, reg, registration_id, days, look))


async def _order_refund_views(db: Db, event: EventRow, reg: RegistrationRow, order_id: str) -> RefundViews:
    return await refunds_due.refunds_for_order(
        db, order_id, {"playerName": reg["playerName"], "payeeName": event["creatorName"], "timeZone": event["timezone"]}
    )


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
    together = None
    if access == "owner" and owed > 0:
        together = await registration_order_owed(db, registration_id) if not reg["sentAt"] else await registration_order_reported(db, registration_id)
    owed_now = together["cents"] if together else owed
    can_pay_balance = (
        owed > 0 and bool(takes_cards and takes_cards["ok"]) and "card" in event["methods"] and access == "owner" and not direct.sent_claim_of(reg)
    )
    order_row = await maybe_one(db, repo.REGISTRATION_ORDER_ID_SQL, [registration_id])
    order_id = order_row["orderId"] if order_row else None
    if order_id and reg["status"] not in CLOSED_STATUSES and await orders.order_summary(db, order_id, access == "owner") is not None:
        paid = await maybe_one(db, repo.ORDER_PAID_SUM_SQL, [order_id])
        refunded = await maybe_one(db, repo.ORDER_REFUNDED_SUM_SQL, [order_id])
        if access == "owner":
            refunds = await _order_refund_views(db, event, reg, order_id)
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
    pay_days = await group_line_svc.bill_pay_days(db, event, reg, order_id) if owed > 0 and not direct.sent_claim_of(reg) else None
    pay_body = pay_when_text(reg["payMethod"], reg["paymentStatus"] == "failed", owed_now, pay_days[0], pay_days[1], event) if pay_days else None
    future = any(d["status"] == "scheduled" and clock.ms(d["endsAt"]) > clock.ms(clock.business_now()) for d in days)
    waitlist_ids = [r["id"] for r in await db.query(repo.WAITLIST_ORDER_SQL, [reg["optionId"]])]
    cancelled = reg["status"] == "cancelled"
    back = await maybe_one(db, repo.BACK_SUM_SQL, [registration_id]) if cancelled else None
    if cancelled and access != "owner":
        refunds_hl = await refunds_due.refunds_for(
            db,
            {"registrationId": registration_id},
            {"playerName": reg["playerName"], "payeeName": event["creatorName"], "timeZone": event["timezone"]},
        )
    else:
        refunds_hl = refunds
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
        "waitlist_ids": waitlist_ids,
        "back": back,
        "refunds_hl": refunds_hl,
    }


@dataclass
class ViewedRegistration:
    registration: RegistrationView
    reg: RegistrationRow
    registration_id: str
    days: list[EventDayView]
    look: DetailLookups


async def _signup_quote_for(t: Db, event: EventRow, reg: RegistrationRow, registration_id: str) -> SignupCancelQuote | None:
    own_row = await maybe_one(t, cancel_repo.OWN_PLAYER_ID, [reg["bookedByUserId"]])
    own = own_row["id"] if own_row else None
    live_ids = {d["id"] for d in await views_svc.list_days(t, event["id"]) if d["status"] == "scheduled"}
    fam = [r for r in await t.query(cancel_repo.FAMILY_SIGNED_UP, [event["id"], reg["bookedByUserId"]]) if live_ids & set(r["dayIds"])]
    if not any(r["id"] == registration_id for r in fam):
        return None
    return await cancel_quote_svc.build_signup_cancel_quote(t, event, fam, own)


def _headline_body(event: EventRow, reg: RegistrationRow, look: DetailLookups) -> str | None:
    if reg["status"] == "invited" and reg["offerExpiresAt"]:
        day = time_lib.format_date_time(reg["offerExpiresAt"], event["timezone"], {"hour": None, "minute": None})
        return f"Answer by {day} at {fmt.short_time(reg['offerExpiresAt'], event['timezone'])}."
    return look["pay_body"]


def _cancel_refund_body(event: EventRow, reg: RegistrationRow, look: DetailLookups) -> str | None:
    if reg["status"] != "cancelled":
        return None
    back = look["back"] or {}
    paid = look["paid"] or {}
    refunds = look["refunds_hl"]
    direct = refunds["refundDirect"] or {}
    sent = refunds["refundSent"] or {}
    paid_n = paid.get("n", 0)
    paid_fee = paid.get("fee", 0)
    if reg.get("sentCents") is not None:
        direct_paid = reg["sentCents"] or 0
    elif (reg.get("paidExternalCents") or 0) > 0:
        direct_paid = reg["paidExternalCents"] or 0
    elif reg.get("paymentStatus") == "paid_external":
        direct_paid = reg.get("priceCents", 0)
    else:
        direct_paid = 0
    bundle: CancelBack = {
        "backPrice": back.get("back", 0),
        "backFee": back.get("fee_back", 0),
        "paidPrice": paid_n - paid_fee,
        "paidFee": paid_fee,
        "directPaid": direct_paid,
        "directBack": (direct.get("amountCents") or 0) + (sent.get("amountCents") or 0),
        "directMethod": sent.get("method") or direct.get("method"),
        "prepaidLeft": None,
    }
    return cancelled_refund_body(late=True, coach_name=event["creatorName"], back=bundle)


async def _detail_view(db: Db, actor: Actor, event: EventRow, access: RegistrationAccess, viewed: ViewedRegistration) -> RegistrationDetail:
    registration, reg, registration_id, days, look = viewed.registration, viewed.reg, viewed.registration_id, viewed.days, viewed.look
    owed, pair = look["owed"], look["pair"]
    paid, together = look["paid"], look["together"]
    group_line, group_players, own_line = await group_line_svc.detail_group_line(db, event, reg, days, look["order_id"], registration["optionLabel"])
    live_sessions = [(d["date"], d["startsAt"]) for d in days if d["status"] == "scheduled"]
    waitlist_ids = look["waitlist_ids"]
    position = waitlist_ids.index(registration_id) + 1 if registration_id in waitlist_ids else None
    quote = None
    if access == "owner" and reg["status"] in ("held", "confirmed", "offered") and live_sessions:
        quote = await dry_run(lambda t: _signup_quote_for(t, event, reg, registration_id))
    pay_for = orders.pay_for(together, registration_id, reg["playerName"])
    parts = await parts_svc.parts_for(db, event, pay_for["ids"]) if access == "owner" else []
    notice = fmt.no_days_text(event["title"]) if event["status"] == "published" and not live_sessions else None
    day_amounts = [part["amountCents"] for part in parts if part["lateFeeCents"] == 0 and part["amountCents"] > 0]
    return {
        "payFor": pay_for,
        "parts": parts,
        "perDayCents": day_amounts[0] if day_amounts else None,
        "order": await orders.order_summary(db, look["order_id"], access == "owner"),
        "registration": registration,
        "event": await views_svc.to_event_view(db, event, None, days),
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
        "paymentStopped": None
        if access != "owner" or notice
        else await stopped.payment_stopped_for(db, "registration", registration_id, reg["status"], reg["paymentStatus"]),
        "refundedCents": look["refunded"]["n"] if look["refunded"] else 0,
        "balanceDueCents": _balance_due_cents(owed, reg, together),
        "canPayBalance": look["can_pay_balance"],
        "refundDirect": look["refunds"]["refundDirect"],
        "refundSent": look["refunds"]["refundSent"],
        "paidCents": paid["n"] if paid else 0,
        "payByCard": card_quote(look["owed_now"]) if look["can_pay_balance"] else None,
        "howToPay": await sent_svc.registration_how_to_pay(
            db,
            event,
            {**reg, "playerName": together["players"], "sentCents": together["cents"], "sentBackCents": together.get("backCents", 0)}
            if together and reg["sentAt"]
            else ({**reg, "playerName": together["players"]} if together else reg),
            together["cents"] if together else None,
        )
        if access == "owner"
        else None,
        "cancelTerms": await cancel_quote_svc.named_terms(db, event, reg, quote) if access == "owner" else None,
        "movedTo": await moving_svc.moved_to(db, registration_id) if reg["status"] == "cancelled" else None,
        "headline": headline_for(
            registration, event["creatorName"], paid["n"] if paid else 0, _headline_body(event, reg, look), _cancel_refund_body(event, reg, look), notice
        ),
        "groupLine": group_line,
        "groupPlayers": group_players,
        "ownLine": own_line,
        "claimState": await claim_checks.claim_state_for(db, {"registrationId": registration_id}) if access == "owner" else None,
        "calendarUrl": None if reg["status"] in CLOSED_STATUSES or not look["future"] else f"/api/registrations/{registration_id}/calendar",
        "notice": notice,
        "purpose": await get_payment_purpose(db, registration_id=registration_id),
        "partnerLink": pairing_svc.partner_link_for(pair) if access == "owner" and pair else None,
        "partnerName": pair["partnerName"] if pair else None,
        "lookingForPartner": pair["lookingForPartner"] if pair else False,
        "playerPhotoUrl": await registration_player_photo(db, actor["userId"], event["creatorProviderId"], registration_id, access),
        "partnerPhotoUrl": await registration_partner_photo(db, actor["userId"], event["creatorProviderId"], registration_id, access),
        "cancelQuote": quote,
        "waitlistPosition": position,
        "canJoinWaitlist": not notice and await can_join_again(db, actor, event, reg),
        "waitlistCount": len(waitlist_ids),
    }
