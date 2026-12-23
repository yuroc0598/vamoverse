from typing import Annotated, Literal

from app.core.schemas import Input, Text, maximum, minimum, trim


class AssistantSend(Input):
    text: Annotated[str, Text(trim, minimum(1), maximum(2000))]


class AssistantResolve(Input):
    action_id: str
    decision: Literal["confirm", "cancel"]
