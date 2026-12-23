from typing import Annotated

from pydantic import AfterValidator, Field

from app.core.bodies import Body
from app.domains.progress.types import Skill
from app.shared.wording import SKILLS


def _in_order(skills: object) -> object:
    return [skill for skill in SKILLS if skill in skills] if isinstance(skills, list) else skills


SkillFocus = Annotated[list[Skill], Field(max_length=8), AfterValidator(_in_order)]


class LessonSkills(Body):
    skills: SkillFocus


class LessonNote(Body):
    note: Annotated[str | None, Field(max_length=20_000)] = None


class LessonTier(Body):
    tier: Annotated[int, Field(ge=1, le=5)]
