from typing import Annotated

from fastapi import APIRouter, Path, Query, Response, status

from app.api.deps import FRESH_SPOTS, Booker, CurrentUser, Database, LinkToken, tracks
from app.api.once import ONCE, Once
from app.api.paging import PageOf
from app.api.route import ApiRoute
from app.core.bodies import Page, PastPage
from app.core.fields import Day
from app.domains.bookings.schemas import (
    AcceptInvite,
    BookingScope,
    Cancellation,
    DeclineInvite,
    FamilyMoveAsk,
    MoveAnswer,
    MoveBooking,
    NewBooking,
    PayMethodChange,
)
from app.domains.bookings.service import booking, cancel_request, checkout, queries
from app.domains.bookings.service import invite_answers as invite_answers_svc
from app.domains.bookings.service import move_answers as move_answers_svc
from app.domains.bookings.service import move_ask as move_ask_svc
from app.domains.bookings.service import move_time as move_time_svc
from app.domains.bookings.service import pay_method as pay_method_svc
from app.domains.bookings.service import use_prepaid as use_prepaid_svc
from app.domains.bookings.types import (
    Booking,
    BookingDetail,
    Cancelled,
    ChangeAccepted,
    ChangeDeclined,
    CheckoutLink,
    FamilyBooked,
    InviteAccepted,
    MoveAnswered,
    MoveCard,
    MoveConflict,
    MovedBooking,
    MoveTargets,
    MyBooking,
    PayMethodChanged,
)
from app.domains.todo.service.todo_completion import finishing_todo

router = APIRouter(prefix="/bookings", tags=["bookings"], route_class=ApiRoute)
BookingId = Annotated[str, Path(alias="bookingId")]


@router.get("", dependencies=[FRESH_SPOTS], summary="Your bookings and your juniors’, upcoming or past. Past takes from/to and names its months.")
async def list_bookings(
    db: Database,
    actor: CurrentUser,
    page: PageOf,
    scope: BookingScope = "upcoming",
    from_: Annotated[Day | None, Query(alias="from", description="Past only: the first day, like 2026-12-31.")] = None,
    to: Annotated[Day | None, Query(alias="to", description="Past only: the last day, like 2026-12-31.")] = None,
) -> Page[MyBooking] | PastPage[MyBooking]:
    rows = await queries.list_my_bookings(db, actor["userId"], scope, from_, to)
    if scope != "past":
        return page.of(rows, lambda row: row["id"])
    return {**page.of(rows, lambda row: row["id"]), "months": await queries.past_months(db, actor["userId"])}


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    dependencies=[tracks(booking.event_name, keep=["method", "useCredit"], extra=lambda given: {"repeat": bool(given.get("repeat"))})],
    summary="Book for yourself or your juniors. Ask for a quote first to see who can join.",
)
async def create_booking(db: Database, actor: Booker, wish: NewBooking, key: Once) -> FamilyBooked:
    return await booking.book(db, actor, wish, key)


@router.get(
    "/{bookingId}",
    dependencies=[FRESH_SPOTS],
    summary="One booking: the lesson, what is paid, and what cancelling would cost. An empty orderStatus does not mean nothing is owed.",
)
async def get_booking(db: Database, actor: CurrentUser, booking_id: BookingId, link: LinkToken = None) -> BookingDetail:
    return await queries.get_booking_detail(db, actor, booking_id, link)


@router.post(
    "/{bookingId}/cancel",
    dependencies=[ONCE, tracks("booking.cancelled", keep=["allInSeries", "waiveFee"])],
    summary="Cancel a booking. Players get back what the rules say. A coach who removes a player always refunds everything.",
)
async def cancel_booking(db: Database, actor: CurrentUser, booking_id: BookingId, wish: Cancellation, link: LinkToken = None) -> Cancelled:
    return await cancel_request.cancel(db, actor, booking_id, wish, link)


@router.post(
    "/{bookingId}/checkout",
    dependencies=[ONCE, tracks("checkout.opened")],
    summary="Get the payment link that confirms a held or offered booking.",
)
async def open_booking_checkout(db: Database, actor: CurrentUser, booking_id: BookingId, link: LinkToken = None) -> CheckoutLink:
    return await checkout.open_checkout(db, actor, booking_id, link)


@router.post(
    "/{bookingId}/pay-balance",
    dependencies=[ONCE, tracks("checkout.opened")],
    summary="Get the card payment link for money still owed on a booking.",
)
async def pay_booking_balance(db: Database, actor: CurrentUser, booking_id: BookingId, link: LinkToken = None) -> CheckoutLink:
    return await checkout.pay_balance_link(db, actor, booking_id, link)


@router.post(
    "/{bookingId}/use-prepaid",
    dependencies=[ONCE],
    summary="Pay for one unpaid private booking with a prepaid lesson.",
)
async def use_prepaid_lesson(db: Database, actor: CurrentUser, booking_id: BookingId, link: LinkToken = None) -> BookingDetail:
    return await use_prepaid_svc.use_prepaid(db, actor, booking_id, link)


@router.put(
    "/{bookingId}/pay-method",
    dependencies=[tracks("payment.method_changed", keep=["method"])],
    summary="Pay a booking you have not paid yet a different way.",
)
async def change_pay_method(db: Database, actor: CurrentUser, booking_id: BookingId, wish: PayMethodChange, link: LinkToken = None) -> PayMethodChanged:
    return await pay_method_svc.change_pay_method(db, actor, booking_id, link, wish.method)


@router.get(
    "/{bookingId}/move-targets",
    summary="Other open times this booked lesson could move to, or why it cannot move.",
)
async def list_booking_move_targets(db: Database, actor: CurrentUser, booking_id: BookingId, link: LinkToken = None) -> MoveTargets:
    return await move_time_svc.list_move_targets(db, actor, booking_id, link)


@router.post(
    "/{bookingId}/move-requests",
    dependencies=[ONCE],
    responses={409: {"model": MoveConflict}},
    summary="Ask the coach to move a one-on-one lesson to another time or place.",
)
async def create_booking_move_request(db: Database, actor: CurrentUser, booking_id: BookingId, body: FamilyMoveAsk, response: Response) -> MoveCard:
    outcome = await move_ask_svc.create_family_request(db, actor, booking_id, body)
    assert outcome["card"] is not None
    response.status_code = 201
    return outcome["card"]


@router.post(
    "/{bookingId}/move",
    dependencies=[ONCE, tracks("booking.moved")],
    summary="Move a booked lesson to another open time. Money paid stays with the booking.",
)
async def move_booking(db: Database, actor: CurrentUser, booking_id: BookingId, wish: MoveBooking, link: LinkToken = None) -> MovedBooking:
    return await move_time_svc.move_booking(db, actor, booking_id, wish.session_id, link)


@router.post(
    "/{bookingId}/answer-move",
    dependencies=[ONCE, tracks("booking.move_answered", keep=["answer"])],
    summary="Answer OK to your lesson being moved.",
)
async def answer_booking_move(db: Database, actor: CurrentUser, booking_id: BookingId, wish: MoveAnswer, link: LinkToken = None) -> MoveAnswered:
    return await finishing_todo(
        "bookings.moveAnswer", actor, {**wish.given(), "bookingId": booking_id}, lambda: move_answers_svc.answer_booking_move(db, actor, booking_id, link)
    )


@router.post(
    "/{bookingId}/accept-change",
    dependencies=[ONCE],
    summary="Accept your lesson being moved, newest change only.",
)
async def accept_lesson_change(db: Database, actor: CurrentUser, booking_id: BookingId, link: LinkToken = None) -> ChangeAccepted:
    return await finishing_todo(
        "moves.answer", actor, {"bookingId": booking_id, "choice": "yes"}, lambda: move_answers_svc.accept_lesson_change(db, actor, booking_id, link)
    )


@router.post(
    "/{bookingId}/decline-change",
    dependencies=[ONCE],
    summary="Decline your lesson being moved: this occurrence is cancelled free.",
)
async def decline_lesson_change(db: Database, actor: CurrentUser, booking_id: BookingId, link: LinkToken = None) -> ChangeDeclined:
    return await finishing_todo(
        "moves.answer", actor, {"bookingId": booking_id, "choice": "no"}, lambda: move_answers_svc.decline_lesson_change(db, actor, booking_id, link)
    )


@router.post(
    "/{bookingId}/accept-invite",
    dependencies=[ONCE, tracks("invite.accepted", keep=["allInSeries", "method"])],
    summary="Accept a coach’s invitation and say how you will pay, if it costs something.",
)
async def accept_invite(db: Database, actor: CurrentUser, booking_id: BookingId, wish: AcceptInvite, link: LinkToken = None) -> InviteAccepted:
    return await finishing_todo(
        "bookings.acceptInvite",
        actor,
        {**wish.given(), "bookingId": booking_id},
        lambda: invite_answers_svc.accept_invites(db, actor, booking_id, link, wish.all_in_series, wish.method, wish.sent, wish.use_credit),
    )


@router.post(
    "/{bookingId}/decline-invite",
    dependencies=[ONCE, tracks("invite.declined", keep=["allInSeries"])],
    summary="Decline a coach’s invitation to a session.",
)
async def decline_invite(db: Database, actor: CurrentUser, booking_id: BookingId, wish: DeclineInvite, link: LinkToken = None) -> Booking:
    return await finishing_todo(
        "bookings.declineInvite",
        actor,
        {**wish.given(), "bookingId": booking_id},
        lambda: invite_answers_svc.decline_invite_request(db, actor, booking_id, link, wish.all_in_series),
    )
