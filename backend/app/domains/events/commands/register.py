from __future__ import annotations

from app.commands.adopt import adopt
from app.commands.registry import Context, command
from app.core.ids import new_id
from app.domains.events.inputs import CampQuoteInput, CancelSignupDayInput, EventRegister, MineQuery, RegistrationRef
from app.domains.events.service import family as family_svc
from app.domains.events.service import quote as quote_svc
from app.domains.events.signup_schemas import NewRegistration
from app.domains.events.types import (
    CancelledSignup,
    CancelledSignupDay,
    CheckoutLinks,
    EventQuote,
    MineRegistration,
    PlacedRegistration,
    RegistrationDetail,
    SignupDayCancellation,
)


@command(
    "events.quote",
    access="user",
    mutates=False,
    assistant=False,
    summary="A camp option with its pay options, the suggested method and the organizer’s pay details, for the shared Pay sheet: same shape as packages.quote.",
)
async def quote(ctx: Context, data: CampQuoteInput) -> EventQuote:
    return await quote_svc.get_quote(ctx.db, ctx.me, data.event_id, data.option_id, data.player_ids)


@command(
    "events.register",
    access="user",
    mutates=True,
    summary="Sign up yourself and/or juniors you manage for an event: photo consent and the waiver (if any) once for everyone; `entries` lists each player and their option (or division). Several players sign up together: one sign-up, one payment for the total (one card fee), one “I’ve sent it”; if any of them can’t, nobody is signed up. For doubles, sign up one player at a time with a partner’s invite code or “looking for a partner”. `method` is one of the option’s payOptions. `requestId` makes retries safe. Card returns a checkout link; Venmo, Zelle and cash sign up right away and are paid to the organizer; a single full option joins the waitlist.",
)
async def register(ctx: Context, data: EventRegister) -> PlacedRegistration:
    return await family_svc.register_family(
        ctx.db,
        ctx.me,
        data.event_id,
        adopt(NewRegistration, data),
        data.request_id if data.request_id is not None else new_id("ord"),
        ctx.ip,
    )


@command(
    "events.mine",
    access="user",
    mutates=False,
    summary="Your sign-ups for camps and matches (and your juniors’), upcoming or past, with the next match once a draw is published. Each row carries orderStatus: your own payer-side status, the same value events.registration returns for that sign-up (null does not mean nothing is owed; see events.registration).",
)
async def mine(ctx: Context, data: MineQuery) -> list[MineRegistration]:
    return await family_svc.list_mine(ctx.db, ctx.me, data.scope)


@command(
    "events.registration",
    access="user",
    mutates=False,
    summary="One sign-up: the event, the days it covers, payment, what cancelling would cost. orderStatus is the status of a pending payment for the eligible payer (the booker or the player’s guardian) or the provider, or null. It carries ref (the order id when scope is order, otherwise the booking or registration id), scope (order, booking or registration), side (pay for the payer, receive for the provider), state (due, sent or failed), held (true while a card checkout is still held; the state is then due), method, amountCents, person and label. For scope order the amount is the whole order; for scope booking or registration it is that one booking or registration, which is also how a fully pay-later order (card after the lesson) is reported, one status per booking. null does not mean nothing is owed: it is also null when the order is paid, mixed or partly settled or partly claimed, for the provider of a booking before its pay window opens (a registration’s provider has no such wait), and for anyone who is not that booker, guardian or provider, such as a co-host. Use the existing payment fields for those. It never decides what can be done: Pay, I paid, held and every other action are still gated by the existing payment fields.",
)
async def registration(ctx: Context, data: RegistrationRef) -> RegistrationDetail:
    return await family_svc.get_registration_detail(ctx.db, ctx.me, data.registration_id, data.token)


@command("events.checkout", access="user", mutates=True, assistant=False, summary="Get the payment link that confirms a held or offered sign-up.")
async def checkout(ctx: Context, data: RegistrationRef) -> CheckoutLinks:
    return await family_svc.open_checkout(ctx.db, ctx.me, data.registration_id, data.token)


@command("events.payBalance", access="user", mutates=True, assistant=False, summary="Get the card payment link for money still owed on a sign-up.")
async def pay_balance(ctx: Context, data: RegistrationRef) -> CheckoutLinks:
    return await family_svc.open_balance_checkout(ctx.db, ctx.me, data.registration_id, data.token)


@command("events.cancelRegistration", access="user", mutates=True, summary="Cancel a sign-up (or leave the waitlist). Refunds follow the event’s refund rule.")
async def cancel_registration(ctx: Context, data: RegistrationRef) -> CancelledSignup:
    return await family_svc.cancel_own_registration(ctx.db, ctx.me, data.registration_id, data.token)


@command(
    "events.cancelSignupDayPreview",
    access="user",
    mutates=False,
    summary="What cancelling one camp day of a sign-up would do, before confirming: the day’s share, the rule and the refund line.",
)
async def cancel_signup_day_preview(ctx: Context, data: CancelSignupDayInput) -> SignupDayCancellation:
    return await family_svc.preview_cancel_day(ctx.db, ctx.me, data.registration_id, data.day_id, data.token)


@command(
    "events.cancelSignupDay",
    access="user",
    mutates=True,
    summary="Cancel one camp day of a sign-up: that day’s share back per the refund rule, the rest of the days stay; cancelling the last remaining day cancels the whole sign-up.",
)
async def cancel_signup_day(ctx: Context, data: CancelSignupDayInput) -> CancelledSignupDay:
    return await family_svc.cancel_own_day(ctx.db, ctx.me, data.registration_id, data.day_id, data.token)
