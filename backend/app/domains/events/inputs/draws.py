from typing import Annotated, Literal

from app.core.schemas import (
    Always,
    Input,
    IsoInstant,
    Items,
    Num,
    Text,
    blank_to_none,
    maximum,
    minimum,
    trim,
    whole,
)


class DrawOptionRef(Input):
    option_id: str


class RegistrationId(Input):
    registration_id: str


class MatchId(Input):
    match_id: str


class GenerateDrawInput(Input):
    option_id: str
    format: Literal["single_elimination", "round_robin"]
    seeding: Literal["rating", "random"]


class SetSeedsInput(Input):
    option_id: str
    order: Annotated[list[str], Items(minimum(2), maximum(128))]


class DrawViewInput(Input):
    event_id: str
    option_id: str


class PairInput(Input):
    registration_id: str
    partner_registration_id: str


class ScheduleMatchInput(Input):
    match_id: str
    starts_at: IsoInstant | None
    court_label: Annotated[str | None, Text(trim, maximum(40), blank_to_none)]


class SetScore(Input):
    a: Annotated[int, Num(whole, minimum(0), maximum(7))]
    b: Annotated[int, Num(whole, minimum(0), maximum(7))]
    tiebreak: Annotated[int | None, Num(whole, minimum(0), maximum(99)), Always()] = None


class MatchTiebreak(Input):
    a: Annotated[int, Num(whole, minimum(0), maximum(99))]
    b: Annotated[int, Num(whole, minimum(0), maximum(99))]


class RecordResultInput(Input):
    match_id: str
    outcome: Literal["completed", "retired", "walkover", "default"]
    winner: Literal["a", "b"]
    sets: Annotated[list[SetScore] | None, Items(maximum(5)), Always()] = None
    match_tiebreak: Annotated[MatchTiebreak | None, Always()] = None
