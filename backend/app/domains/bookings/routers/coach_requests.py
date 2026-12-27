from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import CoachId, CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.db import tx
from app.core.errors import fail
from app.domains.bookings.request_schemas import AcceptJoin, Versioned
from app.domains.bookings.service import request_cards as cards_svc
from app.domains.bookings.service import requests as requests_svc
from app.domains.bookings.service.records import get_booking
from app.domains.bookings.types import JoinCard
from app.domains.todo.service.todo_completion import finishing_todo

router = APIRouter(prefix="/coach/join-requests", tags=["coach"], route_class=ApiRoute)
RequestId = Annotated[str, Path(alias="requestId")]


async def _coach_booking(db: Database, coach: str, booking_id: str) -> None:
    booking = await get_booking(db, booking_id)
    if booking is None or booking["providerId"] != coach:
        raise fail.not_found("Booking")


@router.get("/{requestId}", summary="One request to join a class, for the coach.")
async def get_coach_join_request(db: Database, coach: CoachId, request_id: RequestId) -> JoinCard:
    await _coach_booking(db, coach, request_id)
    return await cards_svc.read_join_card(db, request_id, "coach")


@router.post("/{requestId}/accept", dependencies=[ONCE, tracks("join.accepted")], summary="Accept a request to join. The player is in and is asked to pay.")
async def accept_join_request(db: Database, actor: CurrentUser, coach: CoachId, request_id: RequestId, wish: AcceptJoin) -> JoinCard:
    await _coach_booking(db, coach, request_id)
    return await finishing_todo("bookings.approve", actor, {"bookingId": request_id}, lambda: _accept(db, request_id, wish))


async def _accept(db: Database, request_id: str, wish: AcceptJoin) -> JoinCard:
    async with tx() as t:
        return await requests_svc.accept_join_request(t, request_id, wish.version, wish.allow_over_limit)


@router.post("/{requestId}/add-to-waitlist", dependencies=[ONCE, tracks("join.waitlisted")], summary="Put a request on the waitlist, at the end of the line.")
async def waitlist_join_request(db: Database, actor: CurrentUser, coach: CoachId, request_id: RequestId, wish: Versioned) -> JoinCard:
    await _coach_booking(db, coach, request_id)
    return await finishing_todo("join.waitlisted", actor, {"bookingId": request_id}, lambda: _waitlist(db, request_id, wish.version))


async def _waitlist(db: Database, request_id: str, version: str) -> JoinCard:
    async with tx() as t:
        return await requests_svc.waitlist_join_request(t, request_id, version)


@router.post("/{requestId}/decline", dependencies=[ONCE, tracks("join.declined")], summary="Decline a request to join. The player is told.")
async def decline_join_request(db: Database, actor: CurrentUser, coach: CoachId, request_id: RequestId, wish: Versioned) -> JoinCard:
    await _coach_booking(db, coach, request_id)
    return await finishing_todo("bookings.decline", actor, {"bookingId": request_id}, lambda: _decline(db, request_id, wish.version))


async def _decline(db: Database, request_id: str, version: str) -> JoinCard:
    async with tx() as t:
        return await requests_svc.decline_join_request(t, request_id, version)
