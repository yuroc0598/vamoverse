from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.payments.schemas import BookingRelease, RegistrationRelease
from app.domains.payments.service import holds
from app.domains.payments.types import HeldReleased

router = APIRouter(tags=["checkout"], route_class=ApiRoute)
BookingId = Annotated[str, Path(alias="bookingId")]
RegistrationId = Annotated[str, Path(alias="registrationId")]


@router.post(
    "/bookings/{bookingId}/release-checkout",
    dependencies=[ONCE, tracks("checkout.let_go")],
    summary="Let go a held booking spot when card payment stops instead of waiting for the hold to run out.",
)
async def release_booking_checkout(db: Database, actor: CurrentUser, booking_id: BookingId, _body: BookingRelease | None = None) -> HeldReleased:
    return await holds.release_checkout(db, actor["userId"], booking_id=booking_id)


@router.post(
    "/registrations/{registrationId}/release-checkout",
    dependencies=[ONCE, tracks("checkout.let_go")],
    summary="Let go a held sign-up spot when card payment stops instead of waiting for the hold to run out.",
)
async def release_registration_checkout(
    db: Database, actor: CurrentUser, registration_id: RegistrationId, _body: RegistrationRelease | None = None
) -> HeldReleased:
    return await holds.release_checkout(db, actor["userId"], registration_id=registration_id)
