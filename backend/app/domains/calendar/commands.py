from typing import Any

from app.commands.registry import Context, NoInput, command
from app.core import clock
from app.domains.bookings.service import coach_sessions as sessions_service
from app.domains.calendar import provider_feed_commands as provider_feed_commands
from app.domains.calendar.inputs import (
    CalendarDaysInput,
    CalendarListInput,
    CalendarWeeksInput,
    EveryoneCameInput,
    OfferingsAllInput,
    OfferingsTabInput,
    TodoItemInput,
)
from app.domains.calendar.service.coach_nav import coach_nav
from app.domains.calendar.service.coach_offerings import all_offerings, offerings_tab
from app.domains.calendar.service.coach_week import calendar_days, calendar_weeks
from app.domains.calendar.service.feed import calendar_feed, reset_calendar_feed
from app.domains.calendar.service.list import calendar_list
from app.domains.todo.service.todo_list import todo_list
from app.domains.todo.service.todo_thread import todo_item, todo_thread


@command(
    "calendar.feed",
    access="user",
    mutates=True,
    assistant=False,
    summary="Your private calendar link (Google Calendar or Apple Calendar) that keeps your whole schedule in sync. Created on first use.",
)
async def get_calendar_feed(ctx: Context, _data: NoInput) -> Any:
    return await calendar_feed(ctx.db, ctx.user_id)


@command("calendar.resetFeed", access="user", mutates=True, assistant=False, summary="Replace your calendar link; the old link stops working.")
async def reset_calendar_feed_command(ctx: Context, _data: NoInput) -> Any:
    return await reset_calendar_feed(ctx.db, ctx.user_id)


@command(
    "calendar.list",
    access="user",
    mutates=False,
    summary="Everything you’re part of for a date range (YYYY-MM-DD, at most 366 days, within 12 months back and ahead): lessons you teach, your own lessons, each kid’s, and camp days, including invites, requests, waitlist spots, held and unpaid ones. Each item has its time in your zone (pass timezone from the device), who it belongs to (for the person chips and colours), a pay tag, a status, a clash line, and the page to open. The pay tag is paid, not_paid, pay_at_court or sent. sent is the payer’s open “I paid” claim waiting for the other person; only this tag matches the payer’s Money row and detail orderStatus, and for a whole order its label names the whole order’s amount. paid, not_paid, pay_at_court and an item with no tag are unchanged from before.",
)
async def get_calendar_list(ctx: Context, data: CalendarListInput) -> Any:
    return await calendar_list(ctx.db, ctx.me, from_=data.from_, to=data.to, timezone=data.timezone)


@command(
    "todo.list",
    access="user",
    mutates=False,
    summary="To do: one list across everything you do. Each card says what’s waiting, carries its buttons (a command to run, or a page to open), and goes away once it’s dealt with. badge is the number of cards, each a thing waiting on you; money to send back lives in Money, not here. A card led by a person carries person with that person’s first name and a photo only where the viewer may see it, otherwise null.",
)
async def get_todo_list(ctx: Context, _data: NoInput) -> Any:
    return await todo_list(ctx.db, ctx.me, clock.fixture_business_now())


@command(
    "todo.thread",
    access="user",
    mutates=False,
    summary="The To do thread pinned in Chat: count (open items), pinned (the Chat-list row: title, count, preview, time), open (oldest first) and done (history of what you completed through an item’s own button, newest first). Each item has a title, a short context line, the full sentence in detail, its time, and up to two buttons in todo.list’s shape (primary first). Items finish only through their own action; opening one completes nothing. done keeps 30 days and at most 50 items, and an item that just goes away (a cancelled lesson, an expired offer, someone else answering) leaves the list without a done entry.",
)
async def get_todo_thread(ctx: Context, _data: NoInput) -> Any:
    return await todo_thread(ctx.db, ctx.me, clock.fixture_business_now())


@command(
    "todo.item",
    access="user",
    mutates=False,
    summary="One To do item, open or done, for its details screen (itemId from todo.thread). An item that is gone, or not yours, is not found.",
)
async def get_todo_item(ctx: Context, data: TodoItemInput) -> Any:
    return await todo_item(ctx.db, ctx.me, data.item_id, clock.fixture_business_now())


@command(
    "attendance.everyoneCame",
    access="user",
    mutates=True,
    summary="Mark everyone booked as there, in one step: a lesson (sessionId) or a camp day (eventId and dayId). Anyone already marked stays as marked.",
)
async def mark_everyone_came_command(ctx: Context, data: EveryoneCameInput) -> Any:
    if data.session_id:
        return await sessions_service.mark_session_everyone_came(ctx.db, ctx.me, data.session_id)
    assert data.event_id and data.day_id
    return await sessions_service.mark_event_everyone_came(ctx.db, ctx.me, data.event_id, data.day_id)


@command(
    "coach.nav",
    access="provider",
    mutates=False,
    assistant=False,
    summary="The coach app layout: which tabs to show (Calendar, Lessons, Paid hitting, Camps & tournaments, Money) with badges, the add menu, the profile menu, unread notifications, and a note for Money when card payments are not set up.",
)
async def get_coach_nav(ctx: Context, _data: NoInput) -> Any:
    return await coach_nav(ctx.db, ctx.provider_id, ctx.user_id)


@command(
    "calendar.days",
    access="provider",
    mutates=False,
    summary="Your calendar for a date range (YYYY-MM-DD, your time zone, up to 42 days): every day with its title and everything on it in time order (lessons, group lessons, hitting, camp and tournament days) with who is coming, who hasn’t paid, and alerts. Each day also lists blocks: times you blocked off (once or weekly), labelled Busy; the note is only in timeOff.list. Each item also says whose side it is on (side: teach, play, family or other) and its booking state (state: confirmed, pending, unbooked or cancelled), and the result lists scopes for a display filter (All, I teach, I play) when there is more than one.",
)
async def get_calendar_days(ctx: Context, data: CalendarDaysInput) -> Any:
    return await calendar_days(ctx.db, ctx.provider_id, ctx.user_id, data.from_, data.to)


@command(
    "calendar.weeks",
    access="provider",
    mutates=False,
    summary="Week summaries starting at the week that contains `from` (weekStart: 0 = Sunday … 6 = Saturday): hours on court, how many lessons of each kind, and the camps and tournaments that week.",
)
async def get_calendar_weeks(ctx: Context, data: CalendarWeeksInput) -> Any:
    return await calendar_weeks(ctx.db, ctx.provider_id, ctx.user_id, data.from_, data.count, data.week_start)


@command(
    "offerings.tab",
    access="provider",
    mutates=False,
    summary="The Lessons or Paid hitting tab: what is coming up in the next 14 days, and your weekly or one-time lesson types, each with a one-line summary.",
)
async def get_offerings_tab(ctx: Context, data: OfferingsTabInput) -> Any:
    return await offerings_tab(ctx.db, ctx.provider_id, ctx.user_id, data.kind, data.schedule)


@command(
    "offerings.all",
    access="provider",
    mutates=False,
    summary="Me → Lessons or Paid hitting: every lesson type you’ve made of that kind, Private and invite-only included, and for lessons also the camps and tournaments you host. current is what hasn’t ended (drafts included), oldest start first, except that for lessons the everyday Private lesson (the generated Private title, open to adults, not assigned to anyone) comes first; past is what ended, stopped or was cancelled, newest first. type says which: offering (same card as the tab) or event (id, kind camp or match to open the camp page, summary with dates and price, priceText, cancelText, statusLabel). Every row also carries hasIncome: true when you have taken or are owed money here (your Me → Sessions $ badge); false means no badge. It is never an amount. Rows also carry the amount-free schedule text (whenText, no price) for the Sessions list; per-session ledger totals live on sessions.offered — existing price-carrying fields stay byte-identical for other clients.",
)
async def get_all_offerings(ctx: Context, data: OfferingsAllInput) -> Any:
    return await all_offerings(ctx.db, ctx.provider_id, ctx.user_id, data.kind)
