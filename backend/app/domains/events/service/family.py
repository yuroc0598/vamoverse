from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core.db import Db, dry_run, maybe_one, tx
from app.core.errors import fail
from app.domains.coaches.service import setup as setup_svc
from app.domains.events.repo import commands as repo
from app.domains.events.service import checkout as checkout_svc
from app.domains.events.service import draws as draws_svc
from app.domains.events.service import events as events_svc
from app.domains.events.service import links as links_svc
from app.domains.events.service import registration_detail as detail_svc
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service import sent as sent_svc
from app.domains.events.service import signing_up as signing_up_svc
from app.domains.events.service import views as views_svc
from app.domains.events.service import withdrawals as withdrawals_svc
from app.domains.events.service.events import require_event_row
from app.domains.events.service.perms import with_effects
from app.domains.events.service.signups.records import my_registrations, registration_access
from app.domains.events.signup_schemas import PartnerInviteCode, PartnerLooking, SignupEntry
from app.domains.payments.service import core as payments_core
from app.domains.payments.service import order_status as order_status_svc
from app.domains.payments.service.orders import order_summary
from app.domains.students.service import blocks as blocks_svc
from app.shared import events_format as fmt
from app.shared.wording import MINE_COPY, REGISTRATION_STATUS_LABELS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.signup_schemas import NewRegistration
    from app.domains.events.types import (
        CancelledSignup,
        CancelledSignupDay,
        CheckoutLinks,
        EffectResult,
        MineRegistration,
        PlacedRegistration,
        RegistrationDetail,
        SignupDayCancellation,
    )


async def register_family(db: Db, actor: Actor, event_id: str, wish: NewRegistration, request_id: str, ip: str | None) -> PlacedRegistration:
    entries = wish.entries
    if entries is None:
        entries = [SignupEntry(player_id=wish.player_id, option_id=wish.option_id)] if wish.option_id and wish.player_id else []
    if not entries:
        raise fail.bad_request("Pick who’s playing.", {"reason": "players_required", "field": "entries"})
    me = actor
    creator_provider_id = (await require_event_row(db, event_id))["creatorProviderId"]
    await blocks_svc.require_pair_bookable(
        db,
        me["userId"],
        await blocks_svc.provider_user_id(db, creator_provider_id),
        await blocks_svc.provider_display_name(db, creator_provider_id),
    )
    await blocks_svc.require_not_blocked(db, creator_provider_id, me["userId"])
    await setup_svc.require_can_take_bookings(db, creator_provider_id)
    if len({e.player_id for e in entries}) != len(entries):
        raise fail.bad_request("Each player can only be picked once.", {"reason": "players_repeated", "field": "entries"})
    if len(entries) > 1:
        if any(e.partner_code or e.looking_for_partner for e in entries) or wish.partner:
            raise fail.bad_request("Sign up doubles players one at a time.", {"reason": "partner_invalid"})
        async with tx() as t:
            placed = await signing_up_svc.register_order(t, me, event_id, wish, request_id, ip)
        registrations = [await records_svc.registration_view(db, rid) for rid in placed["registrationIds"]]
        checkout_url = await checkout_svc.registration_order_checkout_url(db, placed["orderId"]) if placed["paymentIds"] else None
        order = await order_summary(db, placed["orderId"])
        return {
            "order": order,
            "registration": registrations[0],
            "registrations": registrations,
            "checkoutUrl": checkout_url,
            "manageUrl": links_svc.registration_path(placed["registrationIds"][0]),
            "message": "Complete payment to confirm the spots."
            if checkout_url
            else f"{order['playersText'] if order and order['playersText'] is not None else ''} are signed up.",
        }
    entry = entries[0]
    if wish.partner is not None:
        partner = wish.partner
    elif entry.partner_code:
        partner = PartnerInviteCode(invite_code=entry.partner_code)
    elif entry.looking_for_partner:
        partner = PartnerLooking(looking_for_partner=True)
    else:
        partner = None
    single = wish.model_copy(update={"entries": None, "option_id": entry.option_id, "player_id": entry.player_id, "partner": partner})
    async with tx() as t:
        placed = await signing_up_svc.register(t, me, event_id, single, ip)
    registration = await records_svc.registration_view(db, placed["registrationId"])
    checkout_url = await checkout_svc.registration_checkout_url(db, placed["registrationId"]) if placed["paymentId"] else None
    return {
        "order": None,
        "registration": registration,
        "registrations": [registration],
        "message": placed["message"],
        "checkoutUrl": checkout_url,
        "manageUrl": links_svc.registration_path(placed["registrationId"]),
    }


async def list_mine(db: Db, actor: Actor, scope: Literal["upcoming", "past"]) -> list[MineRegistration]:
    rows = await my_registrations(db, actor, scope)
    payer_status = await order_status_svc.payer_statuses(db, actor["userId"], {"registrationIds": [r["id"] for r in rows]})
    out = []
    for r in rows:
        event = await events_svc.get_event_row(db, r["eventId"])
        assert event is not None
        reg = await records_svc.get_registration(db, r["id"])
        assert reg is not None
        if event["kind"] == "match" and r["status"] == "confirmed":
            try:
                division = await draws_svc.require_division(db, r["optionId"])
            except Exception:
                division = None
            next_match = await draws_svc.next_match_for(db, r["id"], division)
        else:
            next_match = None
        days = [d for d in await views_svc.list_days(db, r["eventId"]) if d["id"] in reg["dayIds"]]
        live = [d["date"] for d in days if d["status"] == "scheduled"]
        out.append(
            {
                **r,
                "event": await views_svc.to_event_card(db, event),
                "days": days,
                "nextMatch": next_match,
                "groupLine": " · ".join(x for x in [r["optionLabel"], fmt.option_days_text(live, r["optionLabel"]) if live else None] if x),
                "statusText": MINE_COPY["signedUp"] if r["status"] == "confirmed" else REGISTRATION_STATUS_LABELS.get(r["status"], r["status"]),
                "orderStatus": payer_status({"kind": "registration", "id": r["id"]}),
            }
        )
    return out


async def get_registration_detail(db: Db, actor: Actor, registration_id: str, token: str | None) -> RegistrationDetail:
    reg = await records_svc.require_registration(db, registration_id)
    event = await events_svc.get_event_row(db, reg["eventId"])
    assert event is not None
    return await detail_svc.registration_detail(db, actor, registration_id, token, event)


async def open_checkout(db: Db, actor: Actor, registration_id: str, token: str | None) -> CheckoutLinks:
    if await registration_access(db, actor, registration_id, token) != "owner":
        raise fail.forbidden("Only the family can pay.", {"reason": "not_allowed"})
    order_row = await maybe_one(db, repo.REGISTRATION_ORDER_LOOKUP_SQL, [registration_id])
    order_id = order_row["orderId"] if order_row else None
    return {
        "checkoutUrl": await checkout_svc.registration_order_checkout_url(db, order_id)
        if order_id
        else await checkout_svc.registration_checkout_url(db, registration_id)
    }


async def open_balance_checkout(db: Db, actor: Actor, registration_id: str, token: str | None) -> CheckoutLinks:
    if await registration_access(db, actor, registration_id, token) != "owner":
        raise fail.forbidden("Only the family can pay.", {"reason": "not_allowed"})
    order_row = await maybe_one(db, repo.REGISTRATION_OPEN_ORDER_LOOKUP_SQL, [registration_id])
    order_id = order_row["orderId"] if order_row else None
    if order_id:
        owing = await db.query(repo.ORDER_OWING_SQL, [order_id])
        if len(owing) > 1:
            return {"checkoutUrl": await checkout_svc.registration_order_balance_url(db, order_id)}
    return {"checkoutUrl": await checkout_svc.registration_balance_url(db, registration_id)}


async def cancel_own_registration(db: Db, actor: Actor, registration_id: str, token: str | None) -> CancelledSignup:
    if await registration_access(db, actor, registration_id, token) != "owner":
        raise fail.forbidden("Only the family can cancel; the organizer removes sign-ups.", {"reason": "not_allowed"})

    async def go(t: Db) -> EffectResult:
        done = await withdrawals_svc.cancel_registration(t, registration_id)
        return {
            "result": {"registration": await records_svc.registration_view(t, registration_id), "summary": done["summary"]},
            "effects": done["effects"],
        }

    return await with_effects(db, go)


async def preview_cancel_day(db: Db, actor: Actor, registration_id: str, day_id: str, token: str | None) -> SignupDayCancellation:
    if await registration_access(db, actor, registration_id, token) != "owner":
        raise fail.forbidden("Only the family can cancel; the organizer removes sign-ups.", {"reason": "not_allowed"})

    async def go(t: Db) -> SignupDayCancellation:
        o = await withdrawals_svc.cancel_signup_day(t, registration_id, day_id)
        return {
            "dayId": o["dayId"],
            "dayLabel": o["dayLabel"],
            "shareCents": o["shareCents"],
            "feeKeptCents": o["feeKeptCents"],
            "refundedCents": o["refundedCents"],
            "priceAfterCents": o["priceAfterCents"],
            "remainingDays": o["remainingDays"],
            "wholeCancelled": o["wholeCancelled"],
            "rule": o["rule"],
            "refundLine": o["refundLine"],
            "summary": o["summary"],
        }

    return await dry_run(go)


async def cancel_own_day(db: Db, actor: Actor, registration_id: str, day_id: str, token: str | None) -> CancelledSignupDay:
    if await registration_access(db, actor, registration_id, token) != "owner":
        raise fail.forbidden("Only the family can cancel; the organizer removes sign-ups.", {"reason": "not_allowed"})

    async def go(t: Db) -> EffectResult:
        done = await withdrawals_svc.cancel_signup_day(t, registration_id, day_id)
        return {
            "result": {
                "registration": await records_svc.registration_view(t, registration_id),
                "dayId": done["dayId"],
                "dayLabel": done["dayLabel"],
                "shareCents": done["shareCents"],
                "feeKeptCents": done["feeKeptCents"],
                "refundedCents": done["refundedCents"],
                "priceAfterCents": done["priceAfterCents"],
                "remainingDays": done["remainingDays"],
                "wholeCancelled": done["wholeCancelled"],
                "rule": done["rule"],
                "refundLine": done["refundLine"],
                "summary": done["summary"],
            },
            "effects": done["effects"],
        }

    return await with_effects(db, go)


async def mark_own_sent(db: Db, actor: Actor, registration_id: str, method: Literal["venmo", "zelle"], token: str | None) -> RegistrationDetail:
    if await registration_access(db, actor, registration_id, token) != "owner":
        raise fail.forbidden("Only the family can say it was paid.", {"reason": "not_allowed"})
    async with tx() as t:
        await sent_svc.mark_registration_sent(t, registration_id, method)
    await payments_core.close_checkouts(db, {"registrationId": registration_id})
    reg = await records_svc.require_registration(db, registration_id)
    event = await events_svc.get_event_row(db, reg["eventId"])
    assert event is not None
    return await detail_svc.registration_detail(db, actor, registration_id, token, event)
