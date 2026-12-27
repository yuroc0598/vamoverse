from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import FRESH_SPOTS, CoachId, CurrentUser, Database, LinkToken, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.bodies import Complete
from app.core.fields import Day
from app.domains.bookings.coach_schemas import AddPlayer, CancelSession, EventEveryoneCame, InvitePlayer, PhoneInviteToSession, SessionEveryoneCame
from app.domains.bookings.service import cancel_preview as preview_service
from app.domains.bookings.service import coach as coach_service
from app.domains.bookings.service import coach_sessions as sessions_service
from app.domains.bookings.types import (
    AddPlayersResult,
    AttendanceFacts,
    BookingDetail,
    CancelDayResult,
    CancelledSession,
    CoachCancelPreview,
    RosterEntry,
    SessionInvite,
    SessionPhoneInvite,
)
from app.domains.calendar.types import EveryoneCameAnswer
from app.domains.payments.schemas import MarkSent
from app.domains.todo.service.todo_completion import finishing_todo

router = APIRouter(tags=["coach"], route_class=ApiRoute)
SessionId = Annotated[str, Path(alias="sessionId")]
BookingId = Annotated[str, Path(alias="bookingId")]
EventId = Annotated[str, Path(alias="eventId")]
DayId = Annotated[str, Path(alias="dayId")]
LessonDate = Annotated[Day, Path(alias="date")]


@router.post(
    "/bookings/{bookingId}/mark-sent", dependencies=[ONCE, tracks("payment.sent", keep=["method"])], summary="Say you sent what you owe, by Venmo or Zelle."
)
async def mark_booking_sent(db: Database, actor: CurrentUser, booking_id: BookingId, wish: MarkSent, link: LinkToken = None) -> BookingDetail:
    return await finishing_todo(
        "bookings.markSent", actor, {"bookingId": booking_id, "method": wish.method}, lambda: coach_service.mark_booking_sent(db, actor, booking_id, wish, link)
    )


@router.post(
    "/coach/sessions/{sessionId}/players",
    status_code=status.HTTP_201_CREATED,
    dependencies=[ONCE, tracks("booking.added_by_coach", keep=["allFuture"])],
    summary="Add a player from your client list to a session.",
)
async def add_player_to_session(db: Database, coach: CoachId, session_id: SessionId, wish: AddPlayer) -> AddPlayersResult:
    return await sessions_service.add_player_to_session(db, coach, session_id, wish)


@router.post(
    "/coach/sessions/{sessionId}/invites",
    status_code=status.HTTP_201_CREATED,
    dependencies=[ONCE],
    summary="Invite a player from your client list to one session.",
)
async def invite_to_session(db: Database, coach: CoachId, session_id: SessionId, wish: InvitePlayer) -> SessionInvite:
    return await sessions_service.invite_to_session(db, coach, session_id, wish)


@router.post(
    "/coach/sessions/{sessionId}/phone-invites",
    status_code=status.HTTP_201_CREATED,
    dependencies=[ONCE],
    summary="Text a session invite to a phone number.",
)
async def invite_phone_to_session(db: Database, actor: CurrentUser, coach: CoachId, session_id: SessionId, wish: PhoneInviteToSession) -> SessionPhoneInvite:
    return await sessions_service.invite_phone_to_session(db, actor, coach, session_id, wish)


@router.get("/coach/sessions/{sessionId}/roster", dependencies=[FRESH_SPOTS], summary="Who is booked, waitlisted, or requesting for one of your sessions.")
async def get_roster(db: Database, coach: CoachId, session_id: SessionId) -> Complete[RosterEntry]:
    return {"items": await sessions_service.list_session_roster(db, coach, session_id)}


@router.get(
    "/coach/sessions/{sessionId}/attendance",
    summary="Who came to one session, and what marking somebody absent does with the money.",
)
async def get_session_attendance(db: Database, coach: CoachId, session_id: SessionId) -> AttendanceFacts:
    return await sessions_service.get_session_attendance(db, coach, session_id)


@router.post(
    "/coach/sessions/{sessionId}/cancel",
    dependencies=[ONCE],
    summary="Cancel one session, notifying and refunding everyone booked. Show the preview first and send its version.",
)
async def cancel_session(db: Database, coach: CoachId, session_id: SessionId, wish: CancelSession) -> CancelledSession:
    return await sessions_service.cancel_session(db, coach, session_id, wish)


@router.get("/coach/sessions/{sessionId}/cancel-preview", dependencies=[FRESH_SPOTS], summary="What cancelling one session tells and refunds.")
async def cancel_session_preview(db: Database, coach: CoachId, session_id: SessionId) -> CoachCancelPreview:
    return await preview_service.build_session_preview(db, coach, session_id)


@router.post(
    "/coach/days/{date}/cancel-lessons",
    dependencies=[ONCE],
    summary="Cancel all of your sessions on one date, notifying and refunding everyone. Show the preview first and send its version.",
)
async def cancel_lessons_on_day(db: Database, coach: CoachId, date: LessonDate, wish: CancelSession) -> CancelDayResult:
    return await sessions_service.cancel_lessons_on_day(db, coach, date, wish)


@router.get("/coach/days/{date}/cancel-lessons-preview", dependencies=[FRESH_SPOTS], summary="What cancelling a date's sessions tells and refunds.")
async def preview_cancel_lessons_day(db: Database, coach: CoachId, date: LessonDate) -> CoachCancelPreview:
    return await preview_service.build_day_preview(db, coach, date)


@router.post(
    "/coach/sessions/{sessionId}/everyone-came", dependencies=[ONCE, tracks("attendance.everyone")], summary="Mark everyone booked as there, in one step."
)
async def mark_everyone_came(db: Database, actor: CurrentUser, session_id: SessionId, wish: SessionEveryoneCame) -> EveryoneCameAnswer:
    return await finishing_todo(
        "attendance.everyoneCame", actor, {"sessionId": session_id}, lambda: sessions_service.mark_session_everyone_came(db, actor, session_id, wish)
    )


@router.post(
    "/host/events/{eventId}/days/{dayId}/everyone-came",
    dependencies=[ONCE, tracks("attendance.everyone")],
    summary="Mark everyone signed up as there for one camp day.",
)
async def mark_everyone_came_to_event(db: Database, actor: CurrentUser, event_id: EventId, day_id: DayId, wish: EventEveryoneCame) -> EveryoneCameAnswer:
    return await finishing_todo(
        "attendance.everyoneCame",
        actor,
        {"eventId": event_id, "dayId": day_id},
        lambda: sessions_service.mark_event_everyone_came(db, actor, event_id, day_id, wish),
    )
