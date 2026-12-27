from typing import Annotated

from fastapi import APIRouter, Path, Query, status

from app.api.caller import CallerDep
from app.api.deps import FRESH_SPOTS, CurrentUser, Database, LinkToken, tracks
from app.api.once import ONCE, Once
from app.api.paging import PageOf
from app.api.route import ONLY_READS, ApiRoute
from app.core.bodies import Page, PastPage
from app.core.fields import Day
from app.domains.events.service import family as family_svc
from app.domains.events.service import quote as quote_svc
from app.domains.events.service import waitlist as waitlist_svc
from app.domains.events.service.signups.records import reg_past_months
from app.domains.events.signup_schemas import (
    DayCancelBulkInput,
    DayCancelBulkPreviewInput,
    DayCancelConfirmInput,
    DeclineConfirmInput,
    NewRegistration,
    QuotePlayers,
    SignupCancelBulkInput,
    SignupCancelBulkPreviewInput,
    SignupCancelInput,
    SignupScope,
)
from app.domains.events.types import (
    BulkDayCancelResult,
    BulkSignupCancelResult,
    CancelledSignup,
    CancelledSignupDay,
    CheckoutLinks,
    DeclinedInvite,
    DeclineInvitePreview,
    EventQuote,
    MineRegistration,
    PlacedRegistration,
    RegistrationDetail,
    RegistrationView,
    SignupCancelQuote,
    SignupDayCancellation,
)
from app.domains.payments.schemas import MarkSent
from app.domains.todo.service.todo_completion import finishing_todo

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
    return await finishing_todo(
        "events.register",
        actor,
        {"eventId": event_id, "optionId": wish.option_id, "playerId": wish.player_id},
        lambda: family_svc.register_family(db, actor, event_id, wish, key, who.ip),
    )


@router.get("/registrations", dependencies=[FRESH_SPOTS], summary="Your sign-ups and your juniors’, upcoming or past. Past takes from/to and names its months.")
async def list_registrations(
    db: Database,
    actor: CurrentUser,
    page: PageOf,
    scope: SignupScope = "upcoming",
    from_: Annotated[Day | None, Query(alias="from", description="Past only: the first day, like 2026-12-31.")] = None,
    to: Annotated[Day | None, Query(alias="to", description="Past only: the last day, like 2026-12-31.")] = None,
) -> Page[MineRegistration] | PastPage[MineRegistration]:
    rows = await family_svc.list_mine(db, actor, scope, from_, to)
    if scope != "past":
        return page.of(rows, lambda row: row["id"])
    return {**page.of(rows, lambda row: row["id"]), "months": await reg_past_months(db, actor)}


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
    "/registrations/days/cancel-preview",
    openapi_extra=ONLY_READS,
    summary="What cancelling one camp day for chosen children would do, before confirming.",
)
async def preview_cancel_registration_days(db: Database, actor: CurrentUser, wish: DayCancelBulkPreviewInput, link: LinkToken = None) -> SignupCancelQuote:
    return await family_svc.preview_cancel_days(db, actor, wish.day_id, wish.player_ids, link)


@router.post(
    "/registrations/days/cancel",
    dependencies=[ONCE],
    summary="Cancel one camp day for chosen children together; cancelling the last remaining day cancels the whole sign-up.",
)
async def cancel_registration_days(db: Database, actor: CurrentUser, wish: DayCancelBulkInput, link: LinkToken = None) -> BulkDayCancelResult:
    return await family_svc.cancel_own_days(db, actor, wish.day_id, wish.player_ids, link, wish)


@router.post(
    "/registrations/cancel-preview",
    openapi_extra=ONLY_READS,
    summary="What cancelling whole sign-ups for chosen children would do, before confirming.",
)
async def preview_cancel_registrations(db: Database, actor: CurrentUser, wish: SignupCancelBulkPreviewInput, link: LinkToken = None) -> SignupCancelQuote:
    return await family_svc.preview_cancel_signups(db, actor, wish.event_id, wish.player_ids, link)


@router.post(
    "/registrations/cancel",
    dependencies=[ONCE],
    summary="Cancel whole sign-ups for chosen children together, all or nothing.",
)
async def cancel_registrations(db: Database, actor: CurrentUser, wish: SignupCancelBulkInput, link: LinkToken = None) -> BulkSignupCancelResult:
    return await family_svc.cancel_own_signups(db, actor, wish.event_id, wish.player_ids, link, wish)


@router.post(
    "/registrations/{registrationId}/cancel",
    dependencies=[ONCE, tracks("registration.cancelled")],
    summary="Cancel a sign-up or leave the waitlist. Refunds follow the event’s refund rule.",
)
async def cancel_registration(
    db: Database, actor: CurrentUser, registration_id: RegistrationId, link: LinkToken = None, wish: SignupCancelInput | None = None
) -> CancelledSignup:
    return await family_svc.cancel_own_registration(db, actor, registration_id, link, wish)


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
    db: Database, actor: CurrentUser, registration_id: RegistrationId, day_id: DayId, link: LinkToken = None, wish: DayCancelConfirmInput | None = None
) -> CancelledSignupDay:
    return await family_svc.cancel_own_day(db, actor, registration_id, day_id, link, wish)


@router.get(
    "/registrations/{registrationId}/decline-preview",
    dependencies=[FRESH_SPOTS],
    summary="What declining a camp invite would release: every day it covers.",
)
async def preview_decline_registration_invite(
    db: Database, actor: CurrentUser, registration_id: RegistrationId, link: LinkToken = None
) -> DeclineInvitePreview:
    return await family_svc.preview_decline_invite(db, actor, registration_id, link)


@router.post(
    "/registrations/{registrationId}/decline",
    dependencies=[ONCE, tracks("registration.declined")],
    summary="Decline a camp invite. The spots go to the waitlist first.",
)
async def decline_registration_invite(
    db: Database, actor: CurrentUser, registration_id: RegistrationId, link: LinkToken = None, wish: DeclineConfirmInput | None = None
) -> DeclinedInvite:
    return await finishing_todo(
        "events.declineInvite", actor, {"registrationId": registration_id}, lambda: family_svc.decline_own_invite(db, actor, registration_id, link, wish)
    )


@router.post(
    "/registrations/{registrationId}/join-waitlist",
    dependencies=[ONCE],
    summary="Put an ended sign-up on the waitlist. Joining twice keeps one place.",
)
async def join_registration_waitlist(db: Database, actor: CurrentUser, registration_id: RegistrationId) -> RegistrationView:
    return await waitlist_svc.join_waitlist(db, actor, registration_id)


@router.post(
    "/registrations/{registrationId}/mark-sent",
    dependencies=[ONCE, tracks("payment.sent", keep=["method"])],
    summary="Say you have sent what you owe by Venmo or Zelle.",
)
async def mark_registration_sent(
    db: Database, actor: CurrentUser, registration_id: RegistrationId, sent: MarkSent, link: LinkToken = None
) -> RegistrationDetail:
    return await finishing_todo(
        "events.markSent",
        actor,
        {"registrationId": registration_id, "method": sent.method},
        lambda: family_svc.mark_own_sent(db, actor, registration_id, sent.method, link, sent.seenAmountCents),
    )
