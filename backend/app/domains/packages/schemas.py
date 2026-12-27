from collections.abc import Sequence
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, model_validator
from pydantic.functional_validators import AfterValidator

from app.core.bodies import Body
from app.core.fields import BLANK_IS_NONE, MAX_PRICE_CENTS, LeftOut, Refusal, price_up_to, says
from app.shared.types import PayMethod
from app.shared.wording import OFFERING_KINDS

Kind = Literal["private", "semi_private", "group", "hitting"]

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


def sold_by_length(kinds: Sequence[str]) -> bool:
    return "private" in kinds or "hitting" in kinds


def _distinct_kinds(value: list[Kind]) -> list[Kind]:
    if len(set(value)) != len(value):
        raise Refusal("Pick each lesson type once.")
    return value


Kinds = Annotated[list[Kind], says(lambda kinds: len(kinds) >= 1, "Select at least one lesson type."), AfterValidator(_distinct_kinds)]
PriceCents = Annotated[int, Field(ge=0), price_up_to(MAX_PRICE_CENTS), says(lambda price: price >= 100, "Minimum is $1")]


class NewPackage(Body):
    name: Annotated[Name, Field(description="The pack name players see, like 10 private lessons.")]
    credits: Annotated[int, Field(ge=1, le=100, description="How many lessons the pack holds, 1 to 100.")]
    price_cents: Annotated[PriceCents, Field(description="The price in cents. At least $1.")]
    valid_days: Annotated[int | None, Field(ge=7, le=730, description="How many days the credits last. Leave it out for no expiry."), BLANK_IS_NONE] = None
    duration_minutes: Annotated[int | None, Field(ge=15, le=480, description="The lesson length in minutes. Needed for private and hitting packs.")] = None
    kinds: Annotated[Kinds, Field(description="Which lesson types the pack covers. Each once.")]
    active: Annotated[LeftOut[bool], Field(description="Off hides it from sale; buyers keep their credits.")] = True

    @model_validator(mode="after")
    def _shape(self) -> "NewPackage":
        if not sold_by_length(self.kinds):
            self.duration_minutes = None
        self.kinds = [kind for kind in OFFERING_KINDS if kind in self.kinds]
        if sold_by_length(self.kinds) and self.duration_minutes is None:
            raise Refusal("Enter the private lesson length." if all(kind == "private" for kind in self.kinds) else "Enter the lesson length.")
        return self


class PackageChanges(Body):
    name: Annotated[LeftOut[Name], Field(description="The pack name players see, like 10 private lessons.")] = None
    credits: Annotated[LeftOut[Annotated[int, Field(ge=1, le=100)]], Field(description="How many lessons the pack holds, 1 to 100.")] = None
    price_cents: Annotated[LeftOut[PriceCents], Field(description="The price in cents. At least $1.")] = None
    valid_days: Annotated[int | None, Field(ge=7, le=730, description="How many days the credits last. Leave it out for no expiry."), BLANK_IS_NONE] = None
    duration_minutes: Annotated[int | None, Field(ge=15, le=480, description="The lesson length in minutes. Needed for private and hitting packs.")] = None
    kinds: Annotated[LeftOut[Kinds], Field(description="Which lesson types the pack covers. Each once.")] = None
    active: Annotated[LeftOut[bool], Field(description="Off hides it from sale; buyers keep their credits.")] = None


class BuyAsk(Body):
    method: Annotated[
        PayMethod | None,
        Field(description="How you pay: card pays now through checkout, anything else waits for the coach to confirm. Leave it out to decide later."),
    ] = None
    seen_cents: Annotated[int | None, Field(description="The price the sheet showed, without a card fee. A changed price stops the purchase.")] = None
    version: Annotated[str | None, Field(max_length=64, description="The version from the quote you showed. A changed pack stops the purchase.")] = None
