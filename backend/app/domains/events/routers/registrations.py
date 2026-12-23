from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.caller import CallerDep
from app.api.deps import FRESH_SPOTS, CurrentUser, Database, LinkToken, tracks
from app.api.once import ONCE, Once
from app.api.paging import PageOf
from app.api.route import ONLY_READS, ApiRoute
from app.core.bodies import Page
from app.domains.events.service import family as family_svc
from app.domains.events.service import quote as quote_svc
from app.domains.events.signup_schemas import (
    NewRegistration,
    QuotePlayers,
    SignupScope,
)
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
from app.domains.payments.schemas import MarkSent

router = APIRouter(tags=["registrations"], route_class=ApiRoute)
EventId = Annotated[str, Path(alias="eventId")]
OptionId = Annotated[str, Path(alias="optionId")]
RegistrationId = Annotated[str, Path(alias="registrationId")]
DayId = Annotated[str, Path(alias="dayId")]


@router.post(
    "/events/{eventId}/options/{optionId}/quote", openapi_extra=ONLY_READS, summary="What signing up these players costs, and how the organizer takes money."
)
async def quote_event(db: Database, actor: CurrentUser, event_id: EventId, option_id: OptionId, players: QuotePlayers) -> EventQuote:
    return await quote_svc.get_quote(db, actor, event_id, option_id, players.player_ids)


@router.post(
    "/events/{eventId}/registrations",
    status_code=status.HTTP_201_CREATED,
    dependencies=[tracks("registration.created", keep=["method", "photoConsent"], count="entries")],
    summary="Sign up yourself and juniors you manage: one request, one payment, one checkout link.",
)
async def register_for_event(db: Database, actor: CurrentUser, event_id: EventId, wish: NewRegistration, key: Once, who: CallerDep) -> PlacedRegistration:
    return await family_svc.register_family(db, actor, event_id, wish, key, who.ip)


@router.get("/registrations", dependencies=[FRESH_SPOTS], summary="Your sign-ups and your juniors’, upcoming or past.")
async def list_registrations(db: Database, actor: CurrentUser, page: PageOf, scope: SignupScope = "upcoming") -> Page[MineRegistration]:
    return page.of(await family_svc.list_mine(db, actor, scope), lambda row: row["id"])


@router.get("/registrations/{registrationId}", dependencies=[FRESH_SPOTS], summary="One sign-up: the event, the days, payment, what cancelling would cost.")
async def get_registration(db: Database, actor: CurrentUser, registration_id: RegistrationId, link: LinkToken = None) -> RegistrationDetail:
    return await family_svc.get_registration_detail(db, actor, registration_id, link)


@router.post(
    "/registrations/{registrationId}/checkout",
    dependencies=[ONCE, tracks("checkout.opened")],
    summary="The payment link that confirms a sign-up waiting for payment.",
)
async def open_registration_checkout(db: Database, actor: CurrentUser, registration_id: RegistrationId, link: LinkToken = None) -> CheckoutLinks:
    return await family_svc.open_checkout(db, actor, registration_id, link)


@router.post(
    "/registrations/{registrationId}/pay-balance",
    dependencies=[ONCE, tracks("checkout.opened")],
    summary="The card payment link for money still owed on a sign-up.",
)
async def pay_registration_balance(db: Database, actor: CurrentUser, registration_id: RegistrationId, link: LinkToken = None) -> CheckoutLinks:
    return await family_svc.open_balance_checkout(db, actor, registration_id, link)


@router.post(
    "/registrations/{registrationId}/cancel",
    dependencies=[ONCE, tracks("registration.cancelled")],
    summary="Cancel a sign-up or leave the waitlist. Refunds follow the event’s refund rule.",
)
async def cancel_registration(db: Database, actor: CurrentUser, registration_id: RegistrationId, link: LinkToken = None) -> CancelledSignup:
    return await family_svc.cancel_own_registration(db, actor, registration_id, link)


@router.get(
    "/registrations/{registrationId}/days/{dayId}/cancel-preview",
    summary="What cancelling one camp day of a sign-up would do, before confirming.",
)
async def preview_cancel_registration_day(
    db: Database, actor: CurrentUser, registration_id: RegistrationId, day_id: DayId, link: LinkToken = None
) -> SignupDayCancellation:
    return await family_svc.preview_cancel_day(db, actor, registration_id, day_id, link)


@router.post(
    "/registrations/{registrationId}/days/{dayId}/cancel",
    dependencies=[ONCE],
    summary="Cancel one camp day of a sign-up; cancelling the last remaining day cancels the whole sign-up.",
)
async def cancel_registration_day(
    db: Database, actor: CurrentUser, registration_id: RegistrationId, day_id: DayId, link: LinkToken = None
) -> CancelledSignupDay:
    return await family_svc.cancel_own_day(db, actor, registration_id, day_id, link)


@router.post(
    "/registrations/{registrationId}/mark-sent",
    dependencies=[ONCE, tracks("payment.sent", keep=["method"])],
    summary="Say you have sent what you owe by Venmo or Zelle.",
)
async def mark_registration_sent(
    db: Database, actor: CurrentUser, registration_id: RegistrationId, sent: MarkSent, link: LinkToken = None
) -> RegistrationDetail:
    return await family_svc.mark_own_sent(db, actor, registration_id, sent.method, link)
