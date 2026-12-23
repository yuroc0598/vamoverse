from fastapi import APIRouter, status

from app.api.deps import Booker, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.bookings.schemas import OpenTimeBooking
from app.domains.bookings.service import book_time as book_time_svc
from app.domains.bookings.types import FamilyBooked

router = APIRouter(prefix="/open-times", tags=["bookings"], route_class=ApiRoute)


@router.post(
    "/book",
    status_code=status.HTTP_201_CREATED,
    dependencies=[ONCE],
    summary="Book an open time: the lesson and your booking are made together, like booking a session.",
)
async def book_open_time(db: Database, actor: Booker, wish: OpenTimeBooking) -> FamilyBooked:
    return await book_time_svc.book_open_time(db, actor, wish)
