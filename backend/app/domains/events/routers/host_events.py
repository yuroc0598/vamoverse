from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import FRESH_SPOTS, CoachId, CurrentUser, Database
from app.api.once import ONCE
from app.api.paging import PageOf
from app.api.route import ONLY_READS, ApiRoute
from app.domains.bookings.types import MovingIn
from app.domains.events.schemas import CancelReason, EventChanges, EventKindFilter, HostingScope, NewEvent, WaiverText
from app.domains.events.service import host_events
from app.domains.events.service import refunds_page as refunds_page_svc
from app.domains.events.types import CancelledEvent, CancelPreview, EventDetail, EventRefunds, HostingList, NewEventDefaults, SavedWaiver, UpdatedEvent

router = APIRouter(prefix="/host", tags=["events"], route_class=ApiRoute)
EventId = Annotated[str, Path(alias="eventId")]


@router.get("/events", summary="Camps and tournaments you host, and invitations to co-host.")
async def list_hosted_events(db: Database, actor: CurrentUser, page: PageOf, scope: HostingScope = "upcoming", kind: EventKindFilter = None) -> HostingList:
    return await host_events.list_hosted_events(db, actor, scope, kind, page)


@router.get(
    "/events/{eventId}/refunds",
    openapi_extra=ONLY_READS,
    summary="Refunds for cancelled camp days: per-day headlines and one row per family with state and Mark sent.",
)
async def get_event_refunds(db: Database, actor: CurrentUser, event_id: EventId) -> EventRefunds:
    return await refunds_page_svc.event_refunds(db, actor, event_id)


@router.post(
    "/events", dependencies=[ONCE], status_code=status.HTTP_201_CREATED, summary="Create a camp or a tournament. It stays a draft until you publish it."
)
async def create_event(db: Database, coach: CoachId, actor: CurrentUser, event: NewEvent) -> EventDetail:
    return await host_events.create_event(db, coach, actor, event)


@router.get("/event-defaults", summary="What the new event form needs: your courts, audiences and payment choices.")
async def get_event_defaults(db: Database, actor: CurrentUser) -> NewEventDefaults:
    return await host_events.get_event_defaults(db, actor)


@router.get("/events/{eventId}", dependencies=[FRESH_SPOTS], summary="An event you host: details, sign-up counts and what you can do.")
async def get_hosted_event(db: Database, actor: CurrentUser, event_id: EventId) -> EventDetail:
    return await host_events.get_hosted_event(db, actor, event_id)


@router.patch("/events/{eventId}", summary="Change an event. What you leave out stays as it is.")
async def update_event(db: Database, actor: CurrentUser, event_id: EventId, changes: EventChanges) -> UpdatedEvent:
    return await host_events.update_event(db, actor, event_id, changes)


@router.post("/events/{eventId}/update-preview", openapi_extra=ONLY_READS, summary="See who on the waitlist would get a spot before saving an event change.")
async def preview_event_update(db: Database, actor: CurrentUser, event_id: EventId, changes: EventChanges) -> MovingIn:
    return await host_events.preview_event_update(db, actor, event_id, changes)


@router.delete("/events/{eventId}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete an event that is still a draft or has no sign-ups.")
async def delete_event(db: Database, actor: CurrentUser, event_id: EventId) -> None:
    await host_events.delete_event(db, actor, event_id)


@router.post("/events/{eventId}/publish", dependencies=[ONCE], summary="Publish a draft event so people can find it and sign up.")
async def publish_event(db: Database, actor: CurrentUser, event_id: EventId) -> EventDetail:
    return await host_events.publish_event(db, actor, event_id)


@router.post(
    "/events/{eventId}/cancel",
    dependencies=[ONCE],
    summary="Cancel the whole event. Everyone is told and card payments are refunded. Show the preview first and send its version.",
)
async def cancel_event(db: Database, actor: CurrentUser, event_id: EventId, reason: CancelReason) -> CancelledEvent:
    return await host_events.cancel_event(db, actor, event_id, reason)


@router.get("/events/{eventId}/cancel-preview", summary="What cancelling the whole event would do, before confirming.")
async def preview_cancel_event(db: Database, actor: CurrentUser, event_id: EventId) -> CancelPreview:
    return await host_events.preview_cancel_event(db, actor, event_id)


@router.post("/events/{eventId}/leave", dependencies=[ONCE], status_code=status.HTTP_204_NO_CONTENT, summary="Stop co-hosting an event.")
async def leave_event(db: Database, actor: CurrentUser, event_id: EventId) -> None:
    await host_events.leave_event(db, actor, event_id)


@router.put("/events/{eventId}/waiver", summary="Set the event waiver text.")
async def set_waiver(db: Database, actor: CurrentUser, event_id: EventId, waiver: WaiverText) -> SavedWaiver:
    return await host_events.set_waiver(db, actor, event_id, waiver.body)
