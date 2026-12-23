from typing import Annotated, Literal

from pydantic import StringConstraints

from app.core.bodies import Body


class AssistantMessage(Body):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class AssistantDecision(Body):
    decision: Literal["confirm", "cancel"]
