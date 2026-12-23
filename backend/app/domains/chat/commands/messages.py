from __future__ import annotations

from typing import Any

from app.commands.adopt import adopt
from app.commands.registry import Context, NoInput, command
from app.core import clock
from app.core.paging import PageRequest
from app.domains.accounts.service.chat_boundary import chat_boundary_of
from app.domains.chat import inputs
from app.domains.chat.schemas import SendMessage, StartThread
from app.domains.chat.service.contacts import search_chat
from app.domains.chat.service.inbox import list_threads
from app.domains.chat.service.reading import list_messages, mark_thread_read, thread_locations
from app.domains.chat.service.sending import send_from
from app.domains.chat.service.starting import start_thread
from app.domains.chat.service.thread_dates import hide_thread_date, restore_thread_date, thread_dates
from app.domains.chat.service.thread_events import thread_events


@command(
    "messages.threads",
    access="user",
    mutates=False,
    summary="Your conversations, newest first: one per family with each coach, plus every group you’re in (lesson groups, clinics, camps, tournaments, groups a coach made). Each says whether it is a question from someone who hasn’t booked yet, whether you muted it, and for groups a live subtitle (“Tue/Thu 4 PM · 8 kids”, “Dec 21–23”), whether it is past, and whether it is an announcement or a chat.",
)
async def threads(ctx: Context, _data: NoInput) -> Any:
    return await list_threads(ctx.db, ctx.me, clock.fixture_business_now())


@command(
    "messages.read",
    access="user",
    mutates=False,
    chat_boundary="web-session",
    summary="Messages in one conversation (marks it read). A 1:1 starts with one grey line saying how it began (first booking or joining through the coach’s link); nothing else is posted automatically. In groups other families show under a made-up two-word name with a plain avatar unless they chose to show their name and photo in that group; the coach sees real names. Also the group’s live subtitle and what you can do here: why you can’t send, where a private reply goes, the family’s players and Book. Each text message also says shownAs (real if the sender’s real name is shown to you, alias if they show under a made-up name) and senderProfile (where the sender’s real profile can be opened by you, or null). System lines and updates have no sender, so both are null. senderProfile is {type: provider, slug} for a coach’s public page, or {type: person, playerId} when you are a coach and the sender’s own adult profile is an active, not removed, person on your client list (the existing coach-only person page, web only for now; the iPhone app leaves it inactive and must not substitute another page); in every other case, including aliases, parents of kids and members you have no page for, it is null and no other identifier is given. A child is never a target. In a 1:1 (direct or pair) thread.peer is the other person: label, photoUrl, shownAs (always real in a 1:1) and profile (the same provider page or person target a sender gets, or null); it is null in groups and never carries a child, a handle or an id.",
)
async def read(ctx: Context, data: inputs.ReadInput) -> Any:
    seen = await list_messages(ctx.db, ctx.me, data.thread_id, PageRequest(200, "", None), clock.fixture_business_now())
    await mark_thread_read(ctx.db, ctx.me, data.thread_id)
    return {
        "thread": seen["thread"],
        "messages": seen["messages"],
        "chatBoundary": chat_boundary_of(ctx.auth_session_key) if ctx.auth_kind == "web" and ctx.auth_session_key else None,
    }


@command(
    "messages.threadEvents",
    access="user",
    mutates=False,
    summary="A direct thread’s event summary for the day: how many update events happened today, the top labels, and the booking recap rows. Today follows the business clock.",
)
async def thread_events_cmd(ctx: Context, data: inputs.ThreadInput) -> Any:
    return await thread_events(ctx.db, ctx.me, data.thread_id, clock.fixture_business_now())


@command(
    "messages.threadLocations",
    access="user",
    mutates=False,
    summary="Venue pins for one thread you are in: sessions plus scheduled camp/event days with a shared venue that has real map coordinates — {locations: [{id, title, startsAt, endsAt, timezone, lat, lng}]} with ISO instants and the venue label. Same shape for coach and family. Only occurrences with a confirmed enrollment count (your household, kids included, on the family side); invited, held, waitlisted, withdrawn and cancelled never appear, and neither do roster or child ids. Live-now first, then future in time order.",
)
async def thread_locations_cmd(ctx: Context, data: inputs.ThreadInput) -> Any:
    return {"locations": await thread_locations(ctx.db, ctx.me, data.thread_id, clock.fixture_business_now())}


@command(
    "messages.threadDates",
    access="user",
    mutates=False,
    summary="Date-specific chats: the series dates at or after today for one thread you are in — upcoming lesson dates with the per-date thread when one exists, or upcoming camp days. Each row is {date, sessionId, dayId, threadId}. Dates you removed for yourself are left out.",
)
async def thread_dates_cmd(ctx: Context, data: inputs.ThreadInput) -> Any:
    return {"dates": await thread_dates(ctx.db, ctx.me, data.thread_id, clock.fixture_business_now())}


@command(
    "messages.hideThreadDate",
    access="user",
    mutates=True,
    summary="Delete one date row for yourself only (any viewer): the date stays for everyone else, and the thread and its history are untouched. Hiding again changes nothing.",
)
async def hide_thread_date_cmd(ctx: Context, data: inputs.ThreadDateInput) -> Any:
    return await hide_thread_date(ctx.db, ctx.me, data.thread_id, data.date)


@command(
    "messages.restoreThreadDate",
    access="user",
    mutates=True,
    summary="Bring back a date row you deleted for yourself. Restoring a date you never deleted changes nothing.",
)
async def restore_thread_date_cmd(ctx: Context, data: inputs.ThreadDateInput) -> Any:
    return await restore_thread_date(ctx.db, ctx.me, data.thread_id, data.date)


@command(
    "messages.send",
    access="user",
    mutates=True,
    chat_boundary="web-session",
    summary="Send a message in a conversation. The reply’s senderShownAs is always real and senderProfile is always null; read the conversation again (messages.read) to get a profile target. To mention people in a group, pass mentions: the opaque mention values from messages.members for the members you picked; a value that is stale, belongs to another chat, or is not for a member you can mention is refused with mention_invalid and nothing is sent. Typed @text never mentions anyone. Optional mentionSpans says where each picked member sits in the body: a list of {ref, start, end} (ref as in mentions) with 0-based UTF-16 half-open positions in the trimmed body you send, each covering the exact text @member, in order, not overlapping, naming exactly the members in mentions; anything else is refused with mention_invalid and nothing is sent. Without it a mention still notifies but the text shows a neutral @member. The reply and later reads carry optional mentionSpans [{start, end, label}] (label has no @, is how that reader may see that member, or Me for the reader’s own mention); a span with no label this reader may see is left out. To share a place, pass location {lat (-90 to 90), lng (-180 to 180), label? (up to 120 chars)} instead of text: the chat shows a map card. To share a person, pass contact with exactly one of playerId (an adult player — juniors are refused with contact_junior) or providerId (a coach): the chat shows their name with a link to their page. location and contact take no body (one is made for you), no mentions and no mentionSpans.",
)
async def send(ctx: Context, data: inputs.SendInput) -> Any:
    return await send_from(ctx.db, ctx.me, data.thread_id, adopt(SendMessage, data))


@command(
    "messages.start",
    access="user",
    mutates=True,
    summary="Open a conversation. A coach: with a family on your client list (playerId), a lesson group (offeringId), a camp or tournament (eventId), a group you made (groupId), or the family of one sign-up (registrationId). Anyone: with a coach (providerId) or a person (userId) you’re connected with. A 1:1 needs a connection (booking, joining through an invite, or an accepted request); otherwise it’s refused with reason not_connected. A coach can also open the 1:1 with the adult behind a pending paid-hitting request (bookingId): the adult who booked, never the child. A repeating lesson series opens per booked date (sessionId). It only opens or creates the chat; it sends nothing, answers nothing and fills in no text.",
)
async def start(ctx: Context, data: inputs.StartInput) -> Any:
    return await start_thread(ctx.db, ctx.me, adopt(StartThread, data))


@command(
    "messages.search",
    access="user",
    mutates=False,
    summary="Search Chat: your conversations by name, plus people you can message. A coach finds any family on their client list, even ones only in a group; anyone finds their coaches. Other families in your groups never show.",
)
async def search(ctx: Context, data: inputs.SearchInput) -> Any:
    return await search_chat(ctx.db, ctx.me, data.q)
