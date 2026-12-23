from __future__ import annotations

from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, command
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.bookings.inputs import BookingCreate, BookingToken, BookTimeInput, ChangeMethodInput, MineScope, SessionId
from app.domains.bookings.schemas import NewBooking, OpenTimeBooking
from app.domains.bookings.service import book_time as book_time_svc
from app.domains.bookings.service import booking
from app.domains.bookings.service import checkout as checkout_svc
from app.domains.bookings.service import pay_method as pay_method_svc
from app.domains.bookings.service import queries as queries_svc
from app.domains.bookings.service import session_view as session_view_svc
from app.domains.bookings.service import use_prepaid as use_prepaid_svc
from app.shared.wording import ERROR_REASONS


@command(
    "bookings.bookTime",
    access="public",
    mutates=True,
    verified_phone="required",
    summary="Book an open time from availability.open: send its slotToken (and playerId for one of your juniors). Creates the one-person lesson and your booking together, and answers exactly like bookings.create (checkout link, confirmation). 409 time_unavailable if the time was just taken or changed; read availability.open again. requestId is accepted and reserved; it does not deduplicate. A repeat by the player who already holds that time returns the same booking.",
)
async def book_time_command(ctx: Context, data: BookTimeInput) -> Any:
    if not ctx.actor:
        raise fail.unauthorized("Sign in to book. It takes a minute with your mobile number.", {"reason": "sign_in_required"})
    return await book_time_svc.book_open_time(ctx.db, ctx.actor, adopt(OpenTimeBooking, data))


@command(
    "sessions.view",
    access="public",
    mutates=False,
    summary="A session’s public details, plus (when signed in) who you can book and any booking you already have.",
)
async def sessions_view(ctx: Context, data: SessionId) -> Any:
    return await session_view_svc.session_view(ctx.db, ctx.actor, data.session_id)


@command(
    "bookings.create",
    access="public",
    mutates=True,
    verified_phone="required",
    summary="Book for yourself or juniors you manage. Multiple children in the same group can share a payment and card fee; each private lesson or paid-hitting booking is paid separately. Use orders.quote to check eligibility, approvals and waitlist choices. `repeat: { untilDate }` books the selected weekly dates. Use `useCredit: true` without a method only for one eligible prepaid private lesson; otherwise `method` is one of the session’s payOptions. requestId makes retries safe. Card can return a checkout link; checkoutBookingIds identifies any independently held bookings.",
)
async def bookings_create(ctx: Context, data: BookingCreate) -> Any:
    if not ctx.actor:
        raise fail.unauthorized(ERROR_REASONS["sign_in_required"], {"reason": "sign_in_required"})
    return await booking.book(ctx.db, ctx.actor, adopt(NewBooking, data), data.request_id or new_id("ord"))


@command(
    "bookings.mine",
    access="user",
    mutates=False,
    summary="Your bookings (and your juniors’): upcoming or past. Each row carries orderStatus: your own payer-side status, the same value bookings.get returns for that booking (null does not mean nothing is owed; see bookings.get). canShowPayerCardStatus is true only when you booked it or you are the player’s current guardian; it is permission to show payment wording on that row, not proof that you paid or that it is settled, and it stays false on rows you only appear in as the player.",
)
async def bookings_mine(ctx: Context, data: MineScope) -> Any:
    assert ctx.actor is not None
    return await queries_svc.list_my_bookings(ctx.db, ctx.user_id, data.scope)


@command(
    "bookings.get",
    access="user",
    mutates=False,
    summary="Get one booking with its session, payment state, and what cancelling would cost. orderStatus is the status of a pending payment for the eligible payer (the booker or the player’s guardian) or the provider, or null. It carries ref (the order id when scope is order, otherwise the booking or registration id), scope (order, booking or registration), side (pay for the payer, receive for the provider), state (due, sent or failed), held (true while a card checkout is still held; the state is then due), method, amountCents, person and label. For scope order the amount is the whole order; for scope booking or registration it is that one booking or registration, which is also how a fully pay-later order (card after the lesson) is reported, one status per booking. null does not mean nothing is owed: it is also null when the order is paid, mixed or partly settled or partly claimed, for the provider of a booking before its pay window opens (a registration’s provider has no such wait), and for anyone who is not that booker, guardian or provider, such as a co-host. Use the existing payment fields for those. It never decides what can be done: Pay, I paid, held and every other action are still gated by the existing payment fields. confirmationTitle is a ready-to-show headline or null: it is set only when the signed-in viewer is the guardian of the booked child, the booking is that one child’s confirmed lesson with the plain headline, and it is not part of a series or order summary; when set, show it instead of headline.title and leave the player name out of the line under it, and when null nothing changes. It is plain text of at most 100 characters.",
)
async def bookings_get(ctx: Context, data: BookingToken) -> Any:
    assert ctx.actor is not None
    return await queries_svc.get_booking_detail(ctx.db, ctx.actor, data.booking_id, data.token)


@command(
    "bookings.usePrepaid",
    access="user",
    mutates=True,
    verified_phone="required",
    assistant=False,
    summary="Use one matching prepaid lesson for one unpaid private booking.",
)
async def bookings_use_prepaid(ctx: Context, data: BookingToken) -> Any:
    assert ctx.actor is not None
    return await use_prepaid_svc.use_prepaid(ctx.db, ctx.actor, data.booking_id, data.token)


@command(
    "bookings.checkout",
    access="user",
    mutates=True,
    assistant=False,
    summary="Get the payment link that confirms a held or offered booking.",
)
async def bookings_checkout(ctx: Context, data: BookingToken) -> Any:
    assert ctx.actor is not None
    return await checkout_svc.open_checkout(ctx.db, ctx.actor, data.booking_id, data.token)


@command(
    "bookings.payBalance",
    access="user",
    mutates=True,
    assistant=False,
    summary="Get the card payment link for money still owed on a booking (after the session, a failed card, or pay-outside).",
)
async def bookings_pay_balance(ctx: Context, data: BookingToken) -> Any:
    assert ctx.actor is not None
    return await checkout_svc.pay_balance_link(ctx.db, ctx.actor, data.booking_id, data.token)


@command(
    "bookings.changeMethod",
    access="user",
    mutates=True,
    summary="Pick a different way to pay a booking you haven’t paid yet (for example after the coach stopped taking the one you chose).",
)
async def bookings_change_method(ctx: Context, data: ChangeMethodInput) -> Any:
    assert ctx.actor is not None
    return await pay_method_svc.change_pay_method(ctx.db, ctx.actor, data.booking_id, data.token, data.method)
