from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING

from app.core.db import Db
from app.core.errors import fail
from app.core.ids import new_id
from app.core.text import fill
from app.domains.accounts.service.players import get_player
from app.domains.coaches.repo.blocks import blocks_any
from app.domains.coaches.repo.profile import get_provider
from app.domains.events.types import EventRow
from app.domains.progress.copy import COUNT_TEXT
from app.domains.progress.repo import progress as repo
from app.domains.progress.repo.progress import LIVE_BOOKING_SQL
from app.domains.progress.types import DayPlan, OfferingFocus, SavedDayPlan, Skill
from app.shared.time import format_date_time
from app.shared.wording import DEFAULT_TIME_ZONE, PROGRESS_COPY, SKILLS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import Booking
    from app.domains.events.types import EventRow
    from app.domains.progress.types import EditableFocus, FocusView, Progress, ProgressAxis, ProgressSummary


def focus_view(skills: list[Skill]) -> FocusView:
    return {"skills": skills, "text": ", ".join(PROGRESS_COPY["skills"][s] for s in skills) if skills else None}


def progress_summary(axes: list[ProgressAxis]) -> ProgressSummary | None:
    leveled = [(axis["label"], axis["tier"]) for axis in axes if axis["tier"] is not None]
    if len(leveled) < 2 or len({tier for _, tier in leveled}) == 1:
        return None
    top = max(tier for _, tier in leveled)
    bottom = min(tier for _, tier in leveled)
    strongest = next(label for label, tier in leveled if tier == top)
    needs_work = next(label for label, tier in reversed(leveled) if tier == bottom)
    return {"strongest": f"{strongest} {top}", "needsWork": f"{needs_work} {bottom}"}


def _sorted(skills: list[str]) -> list[Skill]:
    return [s for s in SKILLS if s in skills]


async def session_focus(db: Db, session_ids: list[str]) -> dict[str, list[Skill]]:
    if not session_ids:
        return {}
    return {r["sessionId"]: _sorted(r["skills"]) for r in await repo.effective_focus(db, session_ids)}


async def offering_focus(db: Db, offering_id: str) -> list[Skill]:
    return _sorted(await repo.offering_skills(db, offering_id))


async def booking_tags(db: Db, booking_id: str) -> list[Skill]:
    return _sorted(await repo.booking_skills(db, booking_id))


def _refuse_hitting(kind: str) -> None:
    if kind == "hitting":
        raise fail.bad_request("Paid hitting doesn’t have a focus.", {"reason": "hitting_no_focus"})


async def set_session_focus(db: Db, provider_id: str, user_id: str, session_id: str, skills: list[Skill]) -> FocusView:
    kind = await repo.session_kind(db, session_id, provider_id)
    if kind is None:
        raise fail.not_found("Session")
    _refuse_hitting(kind)
    await repo.mark_session_focus_set(db, session_id, user_id)
    await repo.clear_session_focus(db, session_id)
    if skills:
        await repo.insert_session_focus(db, session_id, list(skills))
    return focus_view(skills)


async def set_offering_focus(db: Db, provider_id: str, user_id: str, offering_id: str, skills: list[Skill]) -> OfferingFocus:
    kind = await repo.offering_kind(db, offering_id, provider_id)
    if kind is None:
        raise fail.not_found("Session series")
    _refuse_hitting(kind)
    started = await repo.started_unset_sessions(db, offering_id)
    if started:
        await repo.pin_started_sessions(db, started, user_id)
        await repo.copy_offering_focus_to(db, started, offering_id)
    await repo.clear_offering_focus(db, offering_id)
    if skills:
        await repo.insert_offering_focus(db, offering_id, list(skills))
    updated = await repo.count_future_unset_sessions(db, offering_id)
    if updated == 0:
        text = PROGRESS_COPY["usualFocusSavedNone"]
    elif updated == 1:
        text = PROGRESS_COPY["usualFocusSavedOne"]
    else:
        text = fill(PROGRESS_COPY["usualFocusSaved"], n=updated)
    return {"offeringId": offering_id, "skills": skills, "updatedLessons": updated, "text": text}


async def save_day_plans(db: Db, event_id: str, plans: list[DayPlan]) -> None:
    if not plans:
        return
    by_date = {d["date"]: d["id"] for d in await repo.event_day_dates(db, event_id)}
    for p in plans:
        day_id = by_date.get(p["date"])
        if not day_id:
            raise fail.bad_request(f"{p['date']} isn’t one of its days.", {"reason": "day_invalid"})
        await write_day_plan(db, day_id, p["skills"])


async def write_day_plan(db: Db, day_id: str, skills: list[Skill]) -> None:
    await repo.clear_day_focus(db, day_id)
    if skills:
        await repo.insert_day_focus(db, day_id, list(skills))


async def set_day_plan(db: Db, event: EventRow, day_id: str, skills: list[Skill]) -> SavedDayPlan:
    refuse_match_plan(event["kind"], [day_id])
    if not await repo.day_exists(db, day_id, event["id"]):
        raise fail.not_found("Day")
    await write_day_plan(db, day_id, skills)
    return {"dayId": day_id, **focus_view(skills)}


def refuse_match_plan(kind: str, plans: Sequence[object] | None) -> None:
    if kind == "match" and plans:
        raise fail.bad_request("Only camps have a day plan.", {"reason": "match_no_plan"})


async def set_booking_tags(db: Db, user_id: str, booking: Booking, skills: list[Skill]) -> EditableFocus:
    if booking["playerId"] is not None:
        await refuse_removed(db, booking["playerId"])
    _refuse_hitting(await repo.booking_offering_kind(db, booking["offeringId"]))
    if f"'{booking['status']}'" not in LIVE_BOOKING_SQL:
        raise fail.conflict("This booking is closed.", {"reason": "booking_closed"})
    await repo.prune_booking_tags(db, booking["id"], list(skills))
    if skills:
        await repo.insert_booking_tags(db, booking["id"], list(skills), user_id)
    return {**focus_view(skills), "canEdit": True}


async def refuse_removed(db: Db, player_id: str) -> None:
    if await repo.player_removed(db, player_id):
        raise fail.not_found("Player")


async def on_client_list(db: Db, provider_id: str | None, player_id: str) -> bool:
    if not provider_id:
        return False
    return await repo.client_active(db, provider_id, player_id)


async def progress_for(db: Db, player_id: str, can_set_level: bool, use_sessions: bool = False) -> Progress:
    levels = {row["skill"]: row for row in await repo.skill_levels(db, player_id)}
    counts = await repo.skill_counts(db, player_id, use_sessions)
    words = COUNT_TEXT["sessions" if use_sessions else "lessons"]
    axes: list[ProgressAxis] = []
    for skill in SKILLS:
        level = levels.get(skill)
        lessons = counts.get(skill, 0)
        if lessons == 0:
            lessons_text = words["none"]
        elif lessons == 1:
            lessons_text = words["one"]
        else:
            lessons_text = fill(words["many"], n=lessons)
        axes.append(
            {
                "skill": skill,
                "label": PROGRESS_COPY["skills"][skill],
                "tier": level["tier"] if level else None,
                "tierLabel": PROGRESS_COPY["tiers"][level["tier"] - 1] if level else PROGRESS_COPY["noLevel"],
                "setBy": {"name": level["name"]} if level else None,
                "setAt": level["setAt"] if level else None,
                "setByText": fill(
                    PROGRESS_COPY["setBy"],
                    name=level["name"],
                    date=format_date_time(
                        level["setAt"],
                        level["timezone"] if level["timezone"] is not None else DEFAULT_TIME_ZONE,
                        {"weekday": None, "hour": None, "minute": None},
                    ),
                )
                if level
                else None,
                "lessons": lessons,
                "lessonsText": lessons_text,
            }
        )
    return {
        "title": PROGRESS_COPY["title"],
        "summary": progress_summary(axes),
        "axes": axes,
        "tiers": [{"tier": i + 1, "label": label} for i, label in enumerate(PROGRESS_COPY["tiers"])],
        "canSetLevel": can_set_level and not await repo.player_removed(db, player_id),
    }


async def sessions_word(db: Db, provider_id: str | None) -> bool:
    if not provider_id:
        return False
    provider = await get_provider(db, provider_id)
    return bool(provider and provider["offersHitting"] and not provider["offersCoaching"])


async def set_level(db: Db, provider_id: str, player_id: str, skill: Skill, tier: int) -> Progress:
    if not await on_client_list(db, provider_id, player_id):
        raise fail.not_found("Player")
    await refuse_removed(db, player_id)
    if await repo.current_tier(db, player_id, skill) != tier:
        name = await repo.provider_user_name(db, provider_id)
        await repo.insert_level(db, new_id("lvl"), player_id, skill, tier, provider_id, name)
    return await progress_for(db, player_id, True, await sessions_word(db, provider_id))


async def read_progress(db: Db, actor: Actor, player_id: str) -> Progress:
    player = await get_player(db, player_id)
    if player is None:
        raise fail.not_found("Player")
    coach = await on_client_list(db, actor["providerId"], player_id)
    if not coach and player["userId"] != actor["userId"] and player["guardianUserId"] != actor["userId"]:
        raise fail.not_found("Player")
    if coach and actor["providerId"] and await blocks_any(db, actor["providerId"], [x for x in (player["userId"], player["guardianUserId"]) if x]):
        raise fail.not_found("Player")
    if not coach:
        await refuse_removed(db, player_id)
    return await progress_for(db, player_id, coach, await sessions_word(db, actor["providerId"]) if coach else False)
