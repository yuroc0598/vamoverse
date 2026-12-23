from typing import Any

from app.commands.registry import Context, command
from app.core.db import tx
from app.core.errors import AppError, fail
from app.domains.bookings.service.queries import booking_access
from app.domains.bookings.service.records import require_booking
from app.domains.events.service.perms import require_role
from app.domains.progress.inputs import (
    DayPlanInput,
    LessonRef,
    LessonSetLevelInput,
    OfferingFocusInput,
    PlayerRef,
    ProgressPlayerRef,
    ProgressSetLevelInput,
    SaveNoteInput,
    SessionFocusInput,
    SetWorkedOnInput,
    TagSkillsInput,
)
from app.domains.progress.service import lessons
from app.domains.progress.service.progress import (
    read_progress,
    set_booking_tags,
    set_day_plan,
    set_level,
    set_offering_focus,
    set_session_focus,
)
from app.domains.progress.types import Viewer


def viewer_of(ctx: Context) -> Viewer:
    return {"userId": ctx.user_id, "providerId": ctx.me["providerId"]}


@command(
    "lessons.past",
    access="user",
    mutates=False,
    summary="One lesson for one participant, as the teaching coach or as that participant’s own side (the adult player or the current guardian): date, time, court, that participant’s attendance and payment status, what the lesson worked on, the level radar and the shared lesson note. The coach also gets the editable levels, what the player tagged, a PLAYERS roster for group lessons, and mayEdit (true only once the lesson is over). Paid hitting returns facts only (progressAvailable false). Anyone else, an unknown lesson, a cancelled lesson or a removed player is not found.",
)
async def lesson_past(ctx: Context, data: LessonRef) -> Any:
    return await lessons.lesson_past(ctx.db, viewer_of(ctx), data.session_id, data.player_id)


@command(
    "lessons.history",
    access="user",
    mutates=False,
    summary="The completed lessons of one player, newest first, for that adult player or their current guardian: title, kind, date, time, that player’s own payment wording and whether the coach left a lesson note. Each row opens lessons.past. Only their own lessons: nothing about other players. Coaches who blocked you are left out. A coach reads a client’s history from clients.get.",
)
async def lesson_history(ctx: Context, data: PlayerRef) -> Any:
    return {"history": await lessons.learner_lesson_history(ctx.db, viewer_of(ctx), data.player_id)}


@command(
    "lessons.setWorkedOn",
    access="provider",
    mutates=True,
    summary="The teaching coach sets what a completed lesson worked on. Refused until the lesson is over (lesson_not_completed) and for paid hitting (hitting_no_progress). Returns the refreshed lesson.",
)
async def lesson_set_worked_on(ctx: Context, data: SetWorkedOnInput) -> Any:
    return await lessons.lesson_set_worked_on(viewer_of(ctx), data.session_id, data.player_id, data.skills)


@command(
    "lessons.saveNote",
    access="provider",
    mutates=True,
    summary="The teaching coach saves the shared lesson note for one participant of a completed lesson: the whole text each time (up to 2,000 characters; empty or null removes it). The participant’s own side can read it. It is separate from your private notes about a client. Returns the refreshed lesson.",
)
async def lesson_save_note(ctx: Context, data: SaveNoteInput) -> Any:
    try:
        return await lessons.lesson_save_note(viewer_of(ctx), data.session_id, data.player_id, data.note)
    except AppError as error:
        if error.code == "invalid_input" and error.reason in ("note_invalid", "note_too_long"):
            raise fail.bad_request(error.message, error.details) from error
        raise


@command(
    "lessons.setLevel",
    access="provider",
    mutates=True,
    summary="The teaching coach sets one participant’s level on one skill, from 1 (New) to 5 (Excellent), from a completed lesson. The player must be on your client list. Returns the refreshed lesson, so the radar updates at once.",
)
async def lesson_set_level(ctx: Context, data: LessonSetLevelInput) -> Any:
    return await lessons.lesson_set_level(viewer_of(ctx), data.session_id, data.player_id, data.skill, data.tier)


@command(
    "sessions.setFocus",
    access="provider",
    mutates=True,
    summary="Set what one of your lessons works on (forehand, serve, footwork…). Overrides the series’ usual focus for that lesson. Not for paid hitting.",
)
async def session_set_focus(ctx: Context, data: SessionFocusInput) -> Any:
    async with tx() as t:
        return await set_session_focus(t, ctx.provider_id, ctx.user_id, data.session_id, data.skills)


@command(
    "offerings.setFocus",
    access="provider",
    mutates=True,
    summary="Set a series’ usual focus. Upcoming and new lessons use it unless you changed that lesson’s focus; past lessons keep what they had. Not for paid hitting.",
)
async def offering_set_focus(ctx: Context, data: OfferingFocusInput) -> Any:
    async with tx() as t:
        return await set_offering_focus(t, ctx.provider_id, ctx.user_id, data.offering_id, data.skills)


@command(
    "events.setDayPlan",
    access="user",
    mutates=True,
    summary="Set what one camp day works on. Only the camp’s creator can.",
)
async def event_set_day_plan(ctx: Context, data: DayPlanInput) -> Any:
    async with tx() as t:
        event = (await require_role(t, ctx.me, data.event_id, "creator"))["event"]
        return await set_day_plan(t, event, data.day_id, data.skills)


@command(
    "bookings.tagSkills",
    access="user",
    mutates=True,
    summary="Say what you worked on in a lesson you booked. It counts toward that player’s progress once the lesson is over. Not for paid hitting.",
)
async def booking_tag_skills(ctx: Context, data: TagSkillsInput) -> Any:
    async with tx() as t:
        booking = await require_booking(t, data.booking_id)
        if await booking_access(t, ctx.me, booking, data.token) != "owner":
            raise fail.forbidden("Only the player’s side can say what they worked on.", {"reason": "player_only"})
        return await set_booking_tags(t, ctx.user_id, booking, data.skills)


@command(
    "progress.setLevel",
    access="provider",
    mutates=True,
    summary="Set a player’s level on one skill, from 1 (New) to 5 (Excellent). They must be on your client list. Levels can be changed, not cleared. Skills: forehand, backhand, serve, return, volley, footwork, strategy, mental.",
)
async def progress_set_level(ctx: Context, data: ProgressSetLevelInput) -> Any:
    async with tx() as t:
        return await set_level(t, ctx.provider_id, data.player_id, data.skill, data.tier)


@command(
    "progress.get",
    access="user",
    mutates=False,
    summary="A player’s progress: the latest level on each skill (and which coach set it, when), and how many lessons and camp days worked on it.",
)
async def progress_get(ctx: Context, data: ProgressPlayerRef) -> Any:
    return await read_progress(ctx.db, ctx.me, data.player_id)
