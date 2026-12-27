from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import CurrentUser, Database, LinkToken, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.db import tx
from app.domains.bookings.request_schemas import TakeOffer, Versioned
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service import request_offers as offers_svc
from app.domains.bookings.service import requests as requests_svc
from app.domains.bookings.service.access import require_player_side
from app.domains.bookings.types import JoinCard, TakeOfferNext, WaitPlace
from app.domains.todo.service.todo_completion import finishing_todo

router = APIRouter(prefix="/bookings", tags=["bookings"], route_class=ApiRoute)
BookingId = Annotated[str, Path(alias="bookingId")]


async def _own_booking(db: Database, actor: CurrentUser, booking_id: str, link: LinkToken, action: str) -> None:
    await require_player_side(db, actor, booking_id, link, action)


@router.get("/{bookingId}/join-request", summary="The request to join behind this booking, for the family.")
async def get_join_request(db: Database, actor: CurrentUser, booking_id: BookingId, link: LinkToken = None) -> JoinCard:
    await _own_booking(db, actor, booking_id, link, "read")
    return await cards_svc.read_join_card(db, booking_id, "family")


@router.get("/{bookingId}/wait-place", summary="The place in line behind this booking, for the family.")
async def get_wait_place(db: Database, actor: CurrentUser, booking_id: BookingId, link: LinkToken = None) -> WaitPlace:
    await _own_booking(db, actor, booking_id, link, "read")
    return await cards_svc.read_wait_place(db, booking_id, "family")


@router.post(
    "/{bookingId}/leave-waitlist",
    dependencies=[ONCE, tracks("waitlist.left")],
    summary="Leave the waitlist. The place in line is gone; nothing is booked or charged.",
)
async def leave_waitlist(db: Database, actor: CurrentUser, booking_id: BookingId, wish: Versioned, link: LinkToken = None) -> WaitPlace:
    await _own_booking(db, actor, booking_id, link, "leave the waitlist")
    async with tx() as t:
        return await requests_svc.leave_waitlist(t, booking_id, wish.version)


@router.post(
    "/{bookingId}/decline-offer",
    dependencies=[ONCE, tracks("offer.declined")],
    summary="Say no thanks to an offered spot. The player leaves the waitlist; the next one gets it.",
)
async def decline_offer(db: Database, actor: CurrentUser, booking_id: BookingId, wish: Versioned, link: LinkToken = None) -> WaitPlace:
    await _own_booking(db, actor, booking_id, link, "give up the spot")
    return await offers_svc.decline_offer_checked(db, booking_id, wish.version)


@router.post(
    "/{bookingId}/take-offer",
    dependencies=[ONCE, tracks("offer.taken")],
    summary="Take an offered spot, choosing how to pay. A run-out offer books and charges nothing.",
)
async def take_offer(db: Database, actor: CurrentUser, booking_id: BookingId, wish: TakeOffer, link: LinkToken = None) -> TakeOfferNext:
    await _own_booking(db, actor, booking_id, link, "take the spot")
    return await offers_svc.take_offer_with_checkout(db, actor, booking_id, wish.version, wish.method, wish.sent, wish.use_credit)


@router.post(
    "/{bookingId}/take-back",
    dependencies=[ONCE, tracks("join.taken_back")],
    summary="Take back a request to join. It is over on both sides; nothing is charged.",
)
async def take_back_request(db: Database, actor: CurrentUser, booking_id: BookingId, wish: Versioned, link: LinkToken = None) -> JoinCard:
    await _own_booking(db, actor, booking_id, link, "take back the request")
    return await finishing_todo("join.taken_back", actor, {"bookingId": booking_id}, lambda: _take_back(db, booking_id, wish.version))


async def _take_back(db: Database, booking_id: str, version: str) -> JoinCard:
    async with tx() as t:
        return await requests_svc.take_back_request(t, booking_id, version)
