from typing import Annotated, Literal

from app.core.schemas import (
    Input,
    Opt,
    Text,
    maximum,
    trim,
)


class ViewQuery(Input):
    event_id: str
    partner: Annotated[str | None, Text(maximum(32))] = None


class FindQuery(Input):
    kind: Opt[Literal["camp", "match"]] = None
    area: Opt[Annotated[str, Text(trim, maximum(80))]] = None
    query: Opt[Annotated[str, Text(trim, maximum(80))]] = None


class MineQuery(Input):
    scope: Literal["upcoming", "past"] = "upcoming"


class RegistrationRef(Input):
    registration_id: str
    token: Annotated[str | None, Text(maximum(64))] = None


class OptionRef(Input):
    event_id: str
    option_id: Opt[str] = None
