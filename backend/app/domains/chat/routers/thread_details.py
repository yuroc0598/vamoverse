from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Path, Query, Request, status
from pydantic import BeforeValidator

from app.api.deps import QUEUES_NOTHING, SAME_PAGE, CoachId, CurrentUser, Database
from app.api.once import ONCE
from app.api.paging import page_request
from app.api.route import ApiRoute
from app.core import clock
from app.core.bodies import Page
from app.core.fields import Refusal
from app.core.paging import PageRequest
from app.domains.chat.group_schemas import Announcement, DetailsEdit, MessagePin
from app.domains.chat.service import group_actions as actions
from app.domains.chat.service.anchored_read import read_around
from app.domains.chat.service.book_draft import book_draft
from app.domains.chat.service.group_details import GROUP_RECORDS_PAGE, group_details, group_records
from app.domains.chat.service.group_details_edit import update_group_details
from app.domains.chat.types import AnchoredWindow, AnnouncementItem, BookDraft, DetailsChanged, GroupDetails, PinChange, PinItem

router = APIRouter(tags=["threads"], route_class=ApiRoute)
ThreadId = Annotated[str, Path(alias="threadId")]
MessageId = Annotated[str, Path(alias="messageId")]
PinId = Annotated[str, Path(alias="pinId")]
Which = Annotated[Literal["pins", "announcements"], Query(alias="which")]


def _page_link(value: Any) -> Any:
    if value in ("true", "false"):
        raise Refusal("Send the page link from the previous answer.")
    return value


After = Annotated[str | None, Query(alias="after", max_length=120), BeforeValidator(_page_link)]
Before = Annotated[int | None, Query(alias="before", ge=0, le=100)]
Later = Annotated[int | None, Query(alias="after", ge=0, le=100)]


async def records_page(
    request: Request, limit: Annotated[int, Query(ge=1, le=50)] = GROUP_RECORDS_PAGE, cursor: Annotated[str | None, Query(max_length=600)] = None
) -> PageRequest:
    return await page_request(request, limit, cursor)


RecordsPage = Annotated[PageRequest, Depends(records_page)]


@router.get("/threads/{threadId}/details", summary="Details, pins, announcements and members of one group chat.")
async def get_thread_details(db: Database, actor: CurrentUser, thread_id: ThreadId) -> GroupDetails:
    return await group_details(db, actor, thread_id, clock.fixture_business_now())


@router.put(
    "/threads/{threadId}/details", dependencies=[QUEUES_NOTHING], summary="Coach: save how one group chat presents its time, place, description and plan."
)
async def update_thread_details(actor: CurrentUser, thread_id: ThreadId, edit: DetailsEdit) -> DetailsChanged:
    return await update_group_details(
        actor,
        {
            "threadId": thread_id,
            "time": edit.time,
            "place": {"name": edit.place.name, "note": edit.place.note},
            "description": edit.description,
            "plan": edit.plan,
        },
    )


@router.get("/threads/{threadId}/records", summary="One page of a group chat's pinned items or announcements.")
async def list_thread_records(
    db: Database, actor: CurrentUser, thread_id: ThreadId, page: RecordsPage, which: Which, after: After = None
) -> Page[PinItem] | Page[AnnouncementItem]:
    start = page.place if page.place is not None else after
    found: Any = await group_records(db, actor, thread_id, which, start, page.limit)
    return {"items": found["items"], "nextCursor": page.next_cursor(found["next"]) if found["next"] else None}


@router.post(
    "/threads/{threadId}/announcements",
    status_code=status.HTTP_201_CREATED,
    dependencies=[SAME_PAGE, ONCE],
    summary="Coach: post an announcement to a group chat.",
)
async def announce(db: Database, actor: CurrentUser, thread_id: ThreadId, announcement: Announcement) -> PinChange:
    return await actions.announce(db, actor, thread_id, announcement.body)


@router.post("/threads/{threadId}/pinned-messages", dependencies=[ONCE], summary="Coach: pin a message of a group chat.")
async def pin_message(db: Database, actor: CurrentUser, thread_id: ThreadId, pin: MessagePin) -> PinChange:
    return await actions.pin_message(db, actor, thread_id, pin.message_id)


@router.delete("/threads/{threadId}/pinned-messages/{pinId}", summary="Coach: remove a pin from a group chat.")
async def unpin_message(db: Database, actor: CurrentUser, thread_id: ThreadId, pin_id: PinId) -> PinChange:
    return await actions.unpin(db, actor, thread_id, pin_id)


@router.get(
    "/threads/{threadId}/messages/{messageId}/around", dependencies=[SAME_PAGE], summary="Messages around one message of a group chat, for jumping to it."
)
async def list_messages_around(
    db: Database, actor: CurrentUser, thread_id: ThreadId, message_id: MessageId, before: Before = None, after: Later = None
) -> AnchoredWindow:
    return await read_around(db, actor, thread_id, message_id, before, after)


@router.get("/coach/threads/{threadId}/booking-draft", summary="Coach: what to pre-fill when booking from a 1:1 chat.")
async def get_booking_draft(db: Database, coach: CoachId, actor: CurrentUser, thread_id: ThreadId) -> BookDraft:
    return await book_draft(db, actor, thread_id)
