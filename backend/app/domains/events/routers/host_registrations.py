from typing import Annotated

from fastapi import APIRouter, Path, Query

from app.api.deps import FRESH_SPOTS, CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.paging import PageOf
from app.api.route import ONLY_READS, ApiRoute
from app.core.bodies import Page
from app.domains.events.service import host as host_svc
from app.domains.events.service import host_day_remove as takeoff_svc
from app.domains.events.service import reasons as reasons_svc
from app.domains.events.signup_schemas import (
    ChangedPaidMethod,
    ChosenRefund,
    DayRemoveInput,
    MovedRegistration,
    PaidMethod,
    SentRefund,
    SetAttendance,
    TakeoffDaysInput,
    TakeoffDaysPreviewInput,
    WithdrawnRegistration,
)
from app.domains.events.types import (
    AdmittedSignup,
    AttendanceDay,
    AttendanceRow,
    MarkedPaidSignup,
    MovedSignup,
    PaidSignup,
    RefundMarkedSent,
    RegistrationMoveTargets,
    RegistrationRowView,
    RegistrationSheet,
    RegistrationView,
    RemovedSignup,
    RemovedSignupDay,
    RosterSpots,
    TakeoffDaysPreview,
    TakeoffDaysResult,
)
from app.domains.todo.service.todo_completion import finishing_todo

router = APIRouter(tags=["host"], route_class=ApiRoute)
EventId = Annotated[str, Path(alias="eventId")]
RegistrationId = Annotated[str, Path(alias="registrationId")]
DayId = Annotated[str, Path(alias="dayId")]
WishedOption = Annotated[str | None, Query(alias="optionId")]
WishedDay = Annotated[str | None, Query(alias="dayId")]


@router.get("/host/events/{eventId}/registrations", dependencies=[FRESH_SPOTS], summary="Who signed up: player, option, status, payment, waiver, attendance.")
async def list_event_registrations(
    db: Database, actor: CurrentUser, event_id: EventId, page: PageOf, option_id: WishedOption = None, day_id: WishedDay = None
) -> Page[RegistrationRowView]:
    return page.of(await host_svc.list_event_registrations(db, actor, event_id, option_id, day_id), lambda row: row["registrationId"])


@router.get("/host/events/{eventId}/roster-summary", summary="Spots summary for the roster header: taken includes invites, waitlist is separate.")
async def get_roster_summary(db: Database, actor: CurrentUser, event_id: EventId, option_id: WishedOption = None) -> RosterSpots:
    return await host_svc.summarize_roster(db, actor, event_id, option_id)


@router.get("/host/events/{eventId}/registrations/csv", summary="The sign-up list as a CSV file, without contact details.")
async def export_event_registrations(db: Database, actor: CurrentUser, event_id: EventId) -> RegistrationSheet:
    return await host_svc.export_registrations_csv(db, actor, event_id)


@router.get("/host/events/{eventId}/days/{dayId}/attendance", summary="Attendance for one event day.")
async def get_event_attendance(db: Database, actor: CurrentUser, event_id: EventId, day_id: DayId) -> AttendanceDay:
    return await host_svc.read_attendance(db, actor, event_id, day_id)


@router.put("/host/registrations/{registrationId}/days/{dayId}/attendance", summary="Mark a player present or absent on an event day, or clear it.")
async def set_event_attendance(db: Database, actor: CurrentUser, registration_id: RegistrationId, day_id: DayId, mark: SetAttendance) -> AttendanceRow:
    return await host_svc.save_attendance(db, actor, registration_id, day_id, mark.status)


@router.get(
    "/host/registrations/{registrationId}/move-targets",
    summary="Where a confirmed sign-up can switch: spots left, why a switch is blocked, refund choices, the exact confirm-button text.",
)
async def list_registration_move_targets(db: Database, actor: CurrentUser, registration_id: RegistrationId) -> RegistrationMoveTargets:
    return await host_svc.list_move_targets(db, actor, registration_id)


@router.post(
    "/host/registrations/{registrationId}/move",
    dependencies=[ONCE, tracks("registration.moved", keep=["refund"])],
    summary="Switch a confirmed sign-up to another option, all or nothing. Safe to retry with the same idempotency key.",
)
async def move_registration(db: Database, actor: CurrentUser, registration_id: RegistrationId, move: MovedRegistration) -> MovedSignup:
    return await host_svc.move_signup(db, actor, registration_id, move.to_option_id, move.refund)


@router.post(
    "/host/registrations/{registrationId}/withdraw",
    dependencies=[ONCE, tracks("registration.withdrawn")],
    summary="Withdraw a match entry with no money back. The family is told; to refund, remove the sign-up instead.",
)
async def withdraw_registration(db: Database, actor: CurrentUser, registration_id: RegistrationId, wish: WithdrawnRegistration) -> RegistrationRowView:
    return await host_svc.withdraw_signup(db, actor, registration_id, wish.reason)


@router.post(
    "/host/registrations/{registrationId}/remove",
    dependencies=[ONCE, tracks("registration.removed", keep=["refund"])],
    summary="Remove a sign-up, choosing in the request: refund in full, by the refund rule, or not at all.",
)
async def remove_registration(db: Database, actor: CurrentUser, registration_id: RegistrationId, wish: ChosenRefund) -> RemovedSignup:
    return await host_svc.remove_signup(db, actor, registration_id, wish.refund)


@router.post(
    "/host/registrations/{registrationId}/days/{dayId}/remove",
    dependencies=[ONCE, tracks("registration.day_removed")],
    summary="Take a player off one camp day, refunding that day’s share in full with its card fee. The family is told with the reason.",
)
async def remove_registration_day(db: Database, actor: CurrentUser, registration_id: RegistrationId, day_id: DayId, wish: DayRemoveInput) -> RemovedSignupDay:
    return await host_svc.remove_signup_day(db, actor, registration_id, day_id, reasons_svc.resolve_reason(wish.reason_key, wish.note, wish.reason))


@router.post(
    "/host/registrations/{registrationId}/days/takeoff-preview",
    openapi_extra=ONLY_READS,
    summary="Preview taking a player off several camp days: per-day share, refund and money-back lines.",
)
async def preview_takeoff_days(db: Database, actor: CurrentUser, registration_id: RegistrationId, wish: TakeoffDaysPreviewInput) -> TakeoffDaysPreview:
    return await takeoff_svc.preview_takeoff_days(db, actor, registration_id, wish.day_ids)


@router.post(
    "/host/registrations/{registrationId}/days/takeoff",
    dependencies=[ONCE, tracks("registration.day_removed")],
    summary="Take a player off several camp days at once with one reason, refunding each day’s share in full with its card fee.",
)
async def takeoff_registration_days(db: Database, actor: CurrentUser, registration_id: RegistrationId, wish: TakeoffDaysInput) -> TakeoffDaysResult:
    return await takeoff_svc.takeoff_days(
        db, actor, registration_id, wish.day_ids, wish.version, reasons_svc.resolve_reason(wish.reason_key, wish.note, wish.reason)
    )


@router.post(
    "/host/registrations/{registrationId}/admit",
    dependencies=[FRESH_SPOTS, ONCE, tracks("registration.admitted")],
    summary="Admit a player from the waitlist into a full camp group or division.",
)
async def admit_registration(db: Database, actor: CurrentUser, registration_id: RegistrationId) -> AdmittedSignup:
    return await finishing_todo("events.admit", actor, {"registrationId": registration_id}, lambda: host_svc.admit_signup(db, actor, registration_id))


@router.post(
    "/host/registrations/{registrationId}/mark-paid",
    dependencies=[ONCE, tracks("payment.marked_paid", keep=["method"])],
    summary="Record that a sign-up was paid outside the app.",
)
async def mark_registration_paid(db: Database, actor: CurrentUser, registration_id: RegistrationId, paid: PaidMethod) -> MarkedPaidSignup:
    return await finishing_todo(
        "events.markPaid",
        actor,
        {
            "registrationId": registration_id,
            "method": paid.method,
            **({"seenCents": paid.seen_cents} if "seen_cents" in paid.model_fields_set else {}),
        },
        lambda: host_svc.mark_signup_paid(db, actor, registration_id, paid.method, paid.seen_cents, paid.shown),
    )


@router.post(
    "/host/registrations/{registrationId}/undo-mark-paid",
    dependencies=[ONCE, tracks("payment.unmarked")],
    summary="Undo a Mark paid within 10 minutes, if nothing else happened to that money since.",
)
async def undo_mark_registration_paid(db: Database, actor: CurrentUser, registration_id: RegistrationId) -> PaidSignup:
    return await host_svc.unmark_signup_paid(db, actor, registration_id)


@router.post(
    "/host/registrations/{registrationId}/change-paid",
    dependencies=[ONCE, tracks("payment.method_fixed", keep=["method"])],
    summary="Correct how a sign-up was paid outside the app. Refused once money was sent back.",
)
async def change_registration_paid(db: Database, actor: CurrentUser, registration_id: RegistrationId, fix: ChangedPaidMethod) -> PaidSignup:
    return await host_svc.change_signup_paid_method(db, actor, registration_id, fix.method)


@router.post(
    "/host/registrations/{registrationId}/mark-not-paid",
    dependencies=[ONCE, tracks("payment.unmarked")],
    summary="Put a sign-up you marked paid back to not paid. Refused once money was sent back.",
)
async def mark_registration_not_paid(db: Database, actor: CurrentUser, registration_id: RegistrationId) -> PaidSignup:
    return await host_svc.mark_signup_not_paid(db, actor, registration_id)


@router.post(
    "/host/registrations/{registrationId}/refund-sent",
    dependencies=[ONCE, tracks("refund.sent")],
    summary="Mark a refund you sent outside the app as sent. Without a refund id, marks every unsent refund on the sign-up.",
)
async def mark_registration_refund_sent(db: Database, actor: CurrentUser, registration_id: RegistrationId, wish: SentRefund) -> RefundMarkedSent:
    return await host_svc.mark_refund_sent(db, actor, registration_id, wish.refund_id)


@router.post(
    "/host/registrations/{registrationId}/waive-fee",
    dependencies=[ONCE, tracks("payment.waived")],
    summary="Forgive what a sign-up still owes instead of collecting it.",
)
async def waive_registration_fee(db: Database, actor: CurrentUser, registration_id: RegistrationId) -> RegistrationView:
    return await host_svc.waive_signup_balance(db, actor, registration_id)
