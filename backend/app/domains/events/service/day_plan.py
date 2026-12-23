from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import text
from app.core.db import Db
from app.core.errors import fail
from app.domains.chat.service import group_events
from app.domains.events.repo import day_plan as repo
from app.shared.wording import SKILLS

if TYPE_CHECKING:
    from app.domains.events.types import DayPlanInput, DayPlanResult, EventRow

SKILL_SET = frozenset(SKILLS)


def compose_day_plan(skills: list[str], note: str | None = None) -> str:
    trimmed = text.trim(note) if note is not None else ""
    return f"{', '.join(skills)}{f'. {trimmed}' if trimmed else ''}"


async def post_camp_day_plan(t: Db, event: EventRow, data: DayPlanInput) -> DayPlanResult:
    if event["kind"] != "camp":
        raise fail.bad_request("Day plans are for camps.", {"reason": "not_camp"})
    bad = [s for s in data["skills"] if s not in SKILL_SET]
    if not data["skills"] or bad:
        raise fail.bad_request("Pick at least one skill from the list.", {"reason": "bad_skills"})
    note = data.get("note")
    if note is not None and text.length(note) > 120:
        raise fail.bad_request("Keep the note under 120 characters.", {"reason": "note_too_long"})
    plan = compose_day_plan(data["skills"], note)
    if text.length(plan) > 160:
        raise fail.bad_request("Keep the plan under 160 characters.", {"reason": "plan_too_long"})
    days = await t.query(repo.DAY_SELECT_SQL, [data["dayId"], event["id"]])
    day = days[0] if days else None
    if day is None:
        raise fail.not_found("Day")
    if day["status"] != "scheduled":
        raise fail.conflict("That day is cancelled.", {"reason": "day_cancelled"})
    trimmed = text.trim(note) if note is not None else ""
    note_value = trimmed or None
    await t.query(repo.DAY_UPDATE_SQL, [day["id"], plan, data["skills"], note_value])
    await group_events.post_group_camp_day_plan(
        t,
        {"id": event["id"], "kind": event["kind"], "title": event["title"], "timezone": event["timezone"], "creatorName": event["creatorName"]},
        {"id": day["id"], "startsAt": day["startsAt"]},
        plan,
    )
    return {"dayId": day["id"], "plan": plan, "planSkills": data["skills"], "planNote": note_value}
