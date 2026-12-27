from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core.db import Db, dry_run, maybe_one, tx
from app.core.errors import fail
from app.domains.chat.service.invite_lines import post_camp_invite_declined_line
from app.domains.coaches.service import setup as setup_svc
from app.domains.events.repo import commands as repo
from app.domains.events.repo import events as events_repo
from app.domains.events.service import cancel_quote as cancel_quote_svc
from app.domains.events.service import checkout as checkout_svc
from app.domains.events.service import draws as draws_svc
from app.domains.events.service import events as events_svc
from app.domains.events.service import family_day_cancel as day_cancel_svc
from app.domains.events.service import family_signup_cancel as signup_cancel_svc
from app.domains.events.service import group_line as group_line_svc
from app.domains.events.service import held_reprice as reprice_svc
from app.domains.events.service import links as links_svc
from app.domains.events.service import registration_detail as detail_svc
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service import sent as sent_svc
from app.domains.events.service import signing_up as signing_up_svc
from app.domains.events.service import views as views_svc
from app.domains.events.service import withdrawals as withdrawals_svc
from app.domains.events.service.events import require_event_row
from app.domains.events.service.perms import with_effects
from app.domains.events.service.quote_snapshots import signup_cancel_snapshot, snapshot_reason, snapshot_version
from app.domains.events.service.signups.records import my_registrations, registration_access
from app.domains.events.signup_schemas import (
    DayCancelBulkInput,
    DayCancelConfirmInput,
    DeclineConfirmInput,
    PartnerInviteCode,
    PartnerLooking,
    SignupCancelBulkInput,
    SignupCancelInput,
    SignupEntry,
)
from app.domains.payments.service import core as payments_core
from app.domains.payments.service import order_status as order_status_svc
from app.domains.payments.service.orders import order_summary
from app.domains.payments.service.purposes import freeze_payment_purpose
from app.domains.students.service import blocks as blocks_svc
from app.shared import events_format as fmt
from app.shared.wording import MINE_COPY, REGISTRATION_STATUS_LABELS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.signup_schemas import NewRegistration
    from app.domains.events.types import (
        BulkDayCancelResult,
        BulkSignupCancelResult,
        CancelledSignup,
        CancelledSignupDay,
        CheckoutLinks,
        DeclinedInvite,
        DeclineInvitePreview,
        EffectResult,
        MineRegistration,
        PlacedRegistration,
        RegistrationDetail,
        RepriceLine,
        RepriceNotice,
        SignupCancelQuote,
        SignupDayCancellation,
    )


def reprice_line_of(notice: RepriceNotice | None) -> RepriceLine | None:
    if notice is None:
        return None
    return {
        "wasCents": notice["wasCents"],
        "nowCents": notice["nowCents"],
        "line": reprice_svc.reprice_line(notice["wasCents"], notice["nowCents"]) if notice["wasCents"] != notice["nowCents"] else "",
    }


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
        checkout_url, repriced = await checkout_svc.registration_order_checkout_url(db, placed["orderId"]) if placed["paymentIds"] else (None, None)
        order = await order_summary(db, placed["orderId"])
        return {
            "order": order,
            "registration": registrations[0],
            "registrations": registrations,
            "checkoutUrl": checkout_url,
            "repriced": reprice_line_of(repriced),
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
    checkout_url, repriced = await checkout_svc.registration_checkout_url(db, placed["registrationId"]) if placed["paymentId"] else (None, None)
    return {
        "order": None,
        "registration": registration,
        "registrations": [registration],
        "message": placed["message"],
        "checkoutUrl": checkout_url,
        "repriced": reprice_line_of(repriced),
        "manageUrl": links_svc.registration_path(placed["registrationId"]),
    }


async def list_mine(db: Db, actor: Actor, scope: Literal["upcoming", "past"], from_: str | None = None, to: str | None = None) -> list[MineRegistration]:
    rows = await my_registrations(db, actor, scope, from_, to)
    payer_status = await order_status_svc.payer_statuses(db, actor["userId"], {"registrationIds": [r["id"] for r in rows]})
    option_days: dict[str, dict[str, list[str] | None]] = {}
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
        live_sessions = [(d["date"], d["startsAt"]) for d in days if d["status"] == "scheduled"]
        if r["eventId"] not in option_days:
            option_days[r["eventId"]] = {row["id"]: row["dayIds"] for row in await db.query(events_repo.OPT_DAY_IDS, [r["eventId"]])}
        label: str | None = r["optionLabel"]
        if event["kind"] != "match" and not group_line_svc.option_days_intact(
            [d for d in days if d["status"] == "scheduled"], option_days[r["eventId"]].get(reg["optionId"])
        ):
            label = None
        out.append(
            {
                **r,
                "event": await views_svc.to_event_card(db, event),
                "days": days,
                "nextMatch": next_match,
                "groupLine": " · ".join(
                    x
                    for x in [
                        label,
                        fmt.option_days_text(live, r["optionLabel"], sessions=live_sessions, time_zone=event["timezone"]) if live else None,
                    ]
                    if x
                ),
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
    if order_id:
        checkout_url, repriced = await checkout_svc.registration_order_checkout_url(db, order_id)
    else:
        checkout_url, repriced = await checkout_svc.registration_checkout_url(db, registration_id)
    return {"checkoutUrl": checkout_url, "repriced": reprice_line_of(repriced)}


async def open_balance_checkout(db: Db, actor: Actor, registration_id: str, token: str | None) -> CheckoutLinks:
    if await registration_access(db, actor, registration_id, token) != "owner":
        raise fail.forbidden("Only the family can pay.", {"reason": "not_allowed"})
    order_row = await maybe_one(db, repo.REGISTRATION_OPEN_ORDER_LOOKUP_SQL, [registration_id])
    order_id = order_row["orderId"] if order_row else None
    if order_id:
        owing = await db.query(repo.ORDER_OWING_SQL, [order_id])
        if len(owing) > 1:
            return {"checkoutUrl": await checkout_svc.registration_order_balance_url(db, order_id), "repriced": None}
    return {"checkoutUrl": await checkout_svc.registration_balance_url(db, registration_id), "repriced": None}


async def cancel_own_registration(db: Db, actor: Actor, registration_id: str, token: str | None, wish: SignupCancelInput | None = None) -> CancelledSignup:
    if await registration_access(db, actor, registration_id, token) != "owner":
        raise fail.forbidden("Only the family can cancel; the organizer removes sign-ups.", {"reason": "not_allowed"})
    if wish is None or "version" not in wish.given() or wish.version is None:

        async def go(t: Db) -> EffectResult:
            done = await withdrawals_svc.cancel_registration(t, registration_id)
            return {
                "result": {"registration": await records_svc.registration_view(t, registration_id), "summary": done["summary"]},
                "effects": done["effects"],
            }

        return await with_effects(db, go)
    own = await day_cancel_svc.own_player_id(db, actor["userId"])

    async def fresh_go(t: Db) -> SignupCancelQuote:
        reg = await records_svc.get_registration(t, registration_id)
        if reg is None:
            raise fail.not_found("Registration")
        return await cancel_quote_svc.build_signup_cancel_quote(t, await require_event_row(t, reg["eventId"]), [reg], own)

    fresh = await dry_run(fresh_go)

    async def checked_go(t: Db) -> EffectResult:
        locked = await records_svc.lock_registration(t, registration_id)
        snapshot = await signup_cancel_snapshot(t, locked["event"], [locked["reg"]])
        assert wish is not None
        if snapshot_version(snapshot) != wish.version:
            raise fail.conflict("The request changed. Check it again.", {"reason": snapshot_reason(snapshot, None), "cancelQuote": fresh})
        done = await withdrawals_svc.cancel_registration(t, registration_id)
        return {
            "result": {"registration": await records_svc.registration_view(t, registration_id), "summary": done["summary"]},
            "effects": done["effects"],
        }

    return await with_effects(db, checked_go)


async def preview_decline_invite(db: Db, actor: Actor, registration_id: str, token: str | None) -> DeclineInvitePreview:
    if await registration_access(db, actor, registration_id, token) != "owner":
        raise fail.forbidden("Only the family can decline.", {"reason": "not_allowed"})
    return await withdrawals_svc.preview_decline_invite(db, registration_id)


async def decline_own_invite(db: Db, actor: Actor, registration_id: str, token: str | None, wish: DeclineConfirmInput | None = None) -> DeclinedInvite:
    if await registration_access(db, actor, registration_id, token) != "owner":
        raise fail.forbidden("Only the family can decline.", {"reason": "not_allowed"})

    async def go(t: Db) -> EffectResult:
        done = await withdrawals_svc.decline_invite(t, registration_id, version=wish.version if wish else None)
        from app.domains.todo.service.invite_endings import write_invite_ended

        await write_invite_ended(t, "decline", registration_id=registration_id, sides="coach")
        await post_camp_invite_declined_line(t, registration_id)
        return {
            "result": {
                "registration": await records_svc.registration_view(t, registration_id),
                "message": f"The invite for {done['playerName']} is declined. The spots go to the waitlist first.",
            },
            "effects": records_svc.no_effects(),
        }

    return await with_effects(db, go)


async def preview_cancel_day(db: Db, actor: Actor, registration_id: str, day_id: str, token: str | None) -> SignupDayCancellation:
    return await day_cancel_svc.preview_cancel_day(db, actor, registration_id, day_id, token)


async def cancel_own_day(
    db: Db, actor: Actor, registration_id: str, day_id: str, token: str | None, wish: DayCancelConfirmInput | None = None
) -> CancelledSignupDay:
    return await day_cancel_svc.cancel_own_day(db, actor, registration_id, day_id, token, wish)


async def preview_cancel_days(db: Db, actor: Actor, day_id: str, player_ids: list[str] | None, token: str | None) -> SignupCancelQuote:
    return await day_cancel_svc.preview_cancel_days(db, actor, day_id, player_ids, token)


async def cancel_own_days(db: Db, actor: Actor, day_id: str, player_ids: list[str] | None, token: str | None, wish: DayCancelBulkInput) -> BulkDayCancelResult:
    return await day_cancel_svc.cancel_own_days(db, actor, day_id, player_ids, token, wish)


async def preview_cancel_signups(db: Db, actor: Actor, event_id: str, player_ids: list[str] | None, token: str | None) -> SignupCancelQuote:
    return await signup_cancel_svc.preview_cancel_signups(db, actor, event_id, player_ids, token)


async def cancel_own_signups(
    db: Db, actor: Actor, event_id: str, player_ids: list[str] | None, token: str | None, wish: SignupCancelBulkInput
) -> BulkSignupCancelResult:
    return await signup_cancel_svc.cancel_own_signups(db, actor, event_id, player_ids, token, wish)


async def mark_own_sent(
    db: Db, actor: Actor, registration_id: str, method: Literal["venmo", "zelle"], token: str | None, seen_cents: int | None = None
) -> RegistrationDetail:
    if await registration_access(db, actor, registration_id, token) != "owner":
        raise fail.forbidden("Only the family can say it was paid.", {"reason": "not_allowed"})
    async with tx() as t:
        await sent_svc.mark_registration_sent(t, registration_id, method, seen_cents)
        await freeze_payment_purpose(t, registration_id=registration_id)
    await payments_core.close_checkouts(db, {"registrationId": registration_id})
    reg = await records_svc.require_registration(db, registration_id)
    event = await events_svc.get_event_row(db, reg["eventId"])
    assert event is not None
    return await detail_svc.registration_detail(db, actor, registration_id, token, event)
