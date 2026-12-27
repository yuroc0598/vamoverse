from __future__ import annotations

from app.commands.registry import Context, command
from app.domains.events.inputs import ChangePaidInput, MarkPaidInput, MarkSentInput, RefundSentInput, RegistrationRef
from app.domains.events.service import family as family_svc
from app.domains.events.service import host as host_svc
from app.domains.events.types import MarkedPaidSignup, PaidSignup, RefundMarkedSent, RegistrationDetail, RegistrationView


@command("events.markPaid", access="user", mutates=True, summary="Record that a sign-up was paid outside the app (organizer only).")
async def mark_paid(ctx: Context, data: MarkPaidInput) -> MarkedPaidSignup:
    return await host_svc.mark_signup_paid(ctx.db, ctx.me, data.registration_id, data.method, data.seen_cents, data.shown)


@command(
    "events.unmarkPaid",
    access="user",
    mutates=True,
    summary="Undo Mark paid on a sign-up within 10 minutes, if nothing else happened to that money since (organizer only).",
)
async def unmark_paid(ctx: Context, data: RegistrationRef) -> PaidSignup:
    return await host_svc.unmark_signup_paid(ctx.db, ctx.me, data.registration_id)


@command(
    "events.changePaid",
    access="user",
    mutates=True,
    summary="Fix how a sign-up was paid outside the app (any time after Mark paid; organizer only). Refused once money was sent back.",
)
async def change_paid(ctx: Context, data: ChangePaidInput) -> PaidSignup:
    return await host_svc.change_signup_paid_method(ctx.db, ctx.me, data.registration_id, data.method)


@command(
    "events.markNotPaid",
    access="user",
    mutates=True,
    summary="Put a sign-up you marked paid back to not paid (any time; organizer only). Refused once money was sent back.",
)
async def mark_not_paid(ctx: Context, data: RegistrationRef) -> PaidSignup:
    return await host_svc.mark_signup_not_paid(ctx.db, ctx.me, data.registration_id)


@command(
    "events.markSent",
    access="user",
    mutates=True,
    summary="Tell the organizer you sent what you owe by Venmo or Zelle. Pauses automatic payment reminders until they mark it paid or say it hasn’t arrived.",
)
async def mark_sent(ctx: Context, data: MarkSentInput) -> RegistrationDetail:
    return await family_svc.mark_own_sent(ctx.db, ctx.me, data.registration_id, data.method, data.token)


@command(
    "events.refundSent",
    access="user",
    mutates=True,
    summary="Mark a direct refund on a sign-up as sent (organizers who handle money). Optional refundId limits the action to that refund; without it, marks all unsent refunds on the sign-up. The payer is told; repeating it does nothing.",
)
async def refund_sent(ctx: Context, data: RefundSentInput) -> RefundMarkedSent:
    return await host_svc.mark_refund_sent(ctx.db, ctx.me, data.registration_id, data.refund_id)


@command("events.waive", access="user", mutates=True, summary="Waive what a sign-up still owes (organizer only).")
async def waive(ctx: Context, data: RegistrationRef) -> RegistrationView:
    return await host_svc.waive_signup_balance(ctx.db, ctx.me, data.registration_id)
