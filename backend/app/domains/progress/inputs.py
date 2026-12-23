from typing import Annotated, Any, Literal

from pydantic import AfterValidator

from app.core.schemas import Input, Items, Num, Text, maximum, minimum, whole
from app.shared.wording import SKILLS

Skill = Literal["forehand", "backhand", "serve", "return", "volley", "footwork", "strategy", "mental"]


def _sort_skills(value: Any) -> Any:
    return [s for s in SKILLS if s in value] if isinstance(value, list) else value


SkillList = Annotated[list[Skill], Items(maximum(len(SKILLS))), AfterValidator(_sort_skills)]


class LessonRef(Input):
    session_id: Annotated[str, Text(minimum(1), maximum(80))]
    player_id: Annotated[str, Text(minimum(1), maximum(80))]


class PlayerRef(Input):
    player_id: Annotated[str, Text(minimum(1), maximum(80))]


class SetWorkedOnInput(LessonRef):
    skills: SkillList


class SaveNoteInput(LessonRef):
    note: Annotated[str | None, Text(maximum(20_000))]


class LessonSetLevelInput(LessonRef):
    skill: Skill
    tier: Annotated[int, Num(whole, minimum(1), maximum(5))]


class SessionFocusInput(Input):
    session_id: str
    skills: SkillList


class OfferingFocusInput(Input):
    offering_id: str
    skills: SkillList


class DayPlanInput(Input):
    event_id: str
    day_id: str
    skills: SkillList


class TagSkillsInput(Input):
    booking_id: str
    token: Annotated[str | None, Text(maximum(64))] = None
    skills: SkillList


class ProgressPlayerRef(Input):
    player_id: str


class ProgressSetLevelInput(Input):
    player_id: str
    skill: Skill
    tier: Annotated[int, Num(whole, minimum(1), maximum(5))]
