from typing import Annotated, Any

from fastapi import APIRouter, Path, Query, status

from app.api.caller import CallerDep
from app.api.deps import QUEUES_NOTHING, SAME_PAGE, CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.paging import PageOf
from app.api.route import ONLY_READS, ApiRoute
from app.core import clock
from app.core.bodies import Page
from app.core.errors import AppError
from app.domains.accounts.service.chat_boundary import chat_boundary_of
from app.domains.chat.schemas import ReadPosition, SearchMessages, SearchThreads, SendMessage, StartThread
from app.domains.chat.service import inbox, reading, search_jump, sending, starting, thread_dates
from app.domains.chat.service.contacts import ChatSearchPage, search_page
from app.domains.chat.service.thread_events import thread_events
from app.domains.chat.service.thread_places import thread_courts
from app.domains.chat.service.thread_search import search_thread
from app.domains.chat.types import (
    AnchoredWindow,
    CourtsList,
    DatesList,
    LocationsList,
    Message,
    MessagesPage,
    StartResult,
    Thread,
    ThreadEvents,
    ThreadSearchPage,
)

router = APIRouter(prefix="/threads", tags=["threads"], route_class=ApiRoute)
ThreadId = Annotated[str, Path(alias="threadId", description="One of your conversations.")]
MessageId = Annotated[str, Path(alias="messageId", description="A message of this conversation.")]
Day = Annotated[str, Path(alias="date", description="A day as YYYY-MM-DD.")]
SessionId = Annotated[str, Path(alias="sessionId", description="One scheduled session of this series.")]
Before = Annotated[int, Query(ge=0, le=100, description="How many messages before the hit (at most 100).")]
After = Annotated[int, Query(ge=0, le=100, description="How many messages after the hit (at most 100).")]


def _with_whom(given: dict[str, Any]) -> dict[str, Any]:
    kinds = ("player", "offering", "provider", "event", "registration", "group", "user")
    return {"with": next((kind for kind in kinds if isinstance(given.get(f"{kind}Id"), str)), "unknown")}


@router.get("", summary="Your conversations, newest first: one per family with each coach, plus every group you are in.")
async def list_threads(db: Database, actor: CurrentUser, page: PageOf) -> Page[Thread]:
    return page.of(await inbox.list_threads(db, actor, clock.fixture_business_now()), lambda thread: thread["id"])


@router.post(
    "",
    dependencies=[ONCE, tracks("chat.opened", extra=_with_whom)],
    status_code=status.HTTP_201_CREATED,
    summary="Open a conversation with someone you may message. It sends nothing.",
)
async def start_thread(db: Database, actor: CurrentUser, target: StartThread) -> StartResult:
    return await starting.start_thread(db, actor, target)


@router.get("/{threadId}/messages", dependencies=[SAME_PAGE], summary="Messages of one conversation, newest first. Reading never marks anything read.")
async def list_messages(db: Database, actor: CurrentUser, who: CallerDep, thread_id: ThreadId, page: PageOf) -> MessagesPage:
    seen = await reading.list_messages(db, actor, thread_id, page, clock.fixture_business_now())
    return {
        **seen,
        "chatBoundary": chat_boundary_of(who.auth_session_key) if who.auth_kind == "web" and who.auth_session_key else None,
    }


@router.put(
    "/{threadId}/read-position",
    dependencies=[SAME_PAGE, QUEUES_NOTHING, tracks("chat.read")],
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remember how far you have read: everything up to one message. Never moves backwards.",
)
async def set_read_position(db: Database, actor: CurrentUser, thread_id: ThreadId, position: ReadPosition) -> None:
    await reading.set_read_position(db, actor, thread_id, position.through_message_id)


@router.post(
    "/{threadId}/messages",
    dependencies=[SAME_PAGE, ONCE, tracks("message.sent")],
    status_code=status.HTTP_201_CREATED,
    summary="Send a message in a conversation.",
)
async def send_message(db: Database, actor: CurrentUser, thread_id: ThreadId, sent: SendMessage) -> Message:
    try:
        return await sending.send_from(db, actor, thread_id, sent)
    except AppError as error:
        if error.reason != "mention_invalid":
            raise
        raise AppError("invalid_input", error.message, error.details) from error


@router.post(
    "/search",
    dependencies=[tracks("search.chat", text="q", results=True)],
    openapi_extra=ONLY_READS,
    summary="Search your conversations by name, plus people you can message.",
)
async def search_threads(db: Database, actor: CurrentUser, found: SearchThreads, page: PageOf) -> ChatSearchPage:
    return await search_page(db, actor, found.q, page)


@router.post(
    "/{threadId}/search", dependencies=[SAME_PAGE], openapi_extra=ONLY_READS, summary="Search the text messages of one conversation you are in, newest first."
)
async def search_messages(db: Database, actor: CurrentUser, thread_id: ThreadId, found: SearchMessages) -> ThreadSearchPage:
    return await search_thread(db, actor, thread_id, found.q, found.after, found.limit)


@router.get("/{threadId}/search-hits/{messageId}", dependencies=[SAME_PAGE], summary="Open a bounded window of the conversation around one message you found.")
async def open_search_hit(
    db: Database, actor: CurrentUser, thread_id: ThreadId, message_id: MessageId, before: Before = 25, after: After = 25
) -> AnchoredWindow:
    return await search_jump.open_search_hit(db, actor, thread_id, message_id, before, after)


@router.get("/{threadId}/dates", summary="The dates of a series: coming and past ones, or the archived ones with archived=true.")
async def list_thread_dates(
    db: Database, actor: CurrentUser, thread_id: ThreadId, archived: Annotated[bool, Query(description="Read the archived date chats.")] = False
) -> DatesList:
    return await thread_dates.thread_dates_page(db, actor, thread_id, clock.fixture_business_now(), archived=archived)


@router.put(
    "/{threadId}/hidden-dates/{date}",
    dependencies=[tracks("chat.date_hidden")],
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Hide one date for yourself only; it stays for everyone else.",
)
async def hide_thread_date(db: Database, actor: CurrentUser, thread_id: ThreadId, date: Day) -> None:
    await thread_dates.hide_thread_date(db, actor, thread_id, date)


@router.delete(
    "/{threadId}/hidden-dates/{date}",
    dependencies=[tracks("chat.date_restored")],
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Bring back a date row you deleted for yourself.",
)
async def restore_thread_date(db: Database, actor: CurrentUser, thread_id: ThreadId, date: Day) -> None:
    await thread_dates.restore_thread_date(db, actor, thread_id, date)


@router.put("/{threadId}/hidden-sessions/{sessionId}", status_code=status.HTTP_204_NO_CONTENT, summary="Hide one session for yourself only.")
async def hide_thread_session(db: Database, actor: CurrentUser, thread_id: ThreadId, session_id: SessionId) -> None:
    await thread_dates.hide_thread_session(db, actor, thread_id, session_id)


@router.delete("/{threadId}/hidden-sessions/{sessionId}", status_code=status.HTTP_204_NO_CONTENT, summary="Bring back a session row you deleted for yourself.")
async def restore_thread_session(db: Database, actor: CurrentUser, thread_id: ThreadId, session_id: SessionId) -> None:
    await thread_dates.restore_thread_session(db, actor, thread_id, session_id)


@router.get("/{threadId}/events", summary="Today's update events in one direct thread: how many, the top labels, and your booking recap rows.")
async def get_thread_events(db: Database, actor: CurrentUser, thread_id: ThreadId) -> ThreadEvents:
    return await thread_events(db, actor, thread_id, clock.fixture_business_now())


@router.get("/{threadId}/locations", summary="Venue pins for one thread you are in: sessions plus scheduled camp and event days with real map coordinates.")
async def list_thread_locations(db: Database, actor: CurrentUser, thread_id: ThreadId) -> LocationsList:
    return {"locations": await reading.thread_locations(db, actor, thread_id, clock.fixture_business_now())}


@router.get("/{threadId}/courts", summary="The active home courts of this thread's coach, for everyone in the thread.")
async def list_thread_courts(db: Database, actor: CurrentUser, thread_id: ThreadId) -> CourtsList:
    return {"courts": await thread_courts(db, actor, thread_id)}
