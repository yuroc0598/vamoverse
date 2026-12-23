from collections.abc import Mapping, Sequence
from typing import Annotated, Literal

from pydantic import model_validator
from pydantic.functional_validators import AfterValidator

from app.core.issues import Issue, refuse
from app.core.schemas import Input, Items, Num, Opt, PositivePrice, ProfileSlug, RuledInput, Text, blank_to_none, maximum, minimum, trim, whole
from app.shared.wording import OFFERING_KINDS

Kind = Literal["private", "semi_private", "group", "hitting"]


def sold_by_length(kinds: Sequence[str]) -> bool:
    return "private" in kinds or "hitting" in kinds


def _distinct_kinds(value: list[Kind]) -> list[Kind]:
    if len(set(value)) != len(value):
        refuse("Pick each lesson type once.")
    return value


def _length_issue(kinds: object, duration: object) -> Issue | None:
    if not isinstance(kinds, list) or not sold_by_length(kinds) or duration is not None:
        return None
    return Issue(
        "Enter the private lesson length." if all(kind == "private" for kind in kinds) else "Enter the lesson length.",
        ("durationMinutes",),
    )


class PackageInput(RuledInput):
    id: Opt[str] = None
    name: Annotated[str, Text(trim, minimum(1), maximum(80))]
    credits: Annotated[int, Num(whole, minimum(1), maximum(100))]
    price_cents: PositivePrice
    valid_days: Annotated[int | None, Num(whole, minimum(7), maximum(730), blank_to_none)] = None
    duration_minutes: Annotated[int | None, Num(whole, minimum(15), maximum(480), always=True)] = None
    kinds: Annotated[list[Kind], Items(minimum(1, "Select at least one lesson type.")), AfterValidator(_distinct_kinds)]
    active: Opt[bool] = True

    @classmethod
    def across(cls, data: Mapping[str, object]) -> Sequence[Issue]:
        issue = _length_issue(data.get("kinds"), data.get("durationMinutes"))
        return [issue] if issue is not None else []

    @model_validator(mode="after")
    def _shape(self) -> "PackageInput":
        if not sold_by_length(self.kinds):
            self.duration_minutes = None
        self.kinds = [kind for kind in OFFERING_KINDS if kind in self.kinds]
        return self


class PackagesPublicInput(Input):
    slug: ProfileSlug


class PackagesDeleteInput(Input):
    package_id: str


class PackagesQuoteInput(Input):
    package_id: str


class PackagesBuyInput(Input):
    package_id: str
    method: Literal["card", "venmo", "zelle", "cash"] | None = None
    request_id: Opt[Annotated[str, Text(minimum(8), maximum(64))]] = None


class PackagesMarkInput(Input):
    purchase_id: str
