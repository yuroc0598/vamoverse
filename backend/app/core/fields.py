import math
import re
from collections.abc import Callable
from typing import Annotated, Any, TypeVar

from pydantic import AfterValidator, AnyUrl, BeforeValidator, Field, StringConstraints, TypeAdapter, ValidationError, WithJsonSchema
from pydantic.json_schema import SkipJsonSchema

from app.core import numbers, text

T = TypeVar("T")

MAX_SAFE = 2**53 - 1
DATE = r"(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))"
TIME = r"(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?"
EMAIL = r"\A(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}\Z"
MAX_SESSION_PRICE_CENTS = 100_000
MAX_PRICE_CENTS = 1_000_000


def is_in_reach(moment: str) -> bool:
    return "1900" <= moment[:4] <= "9998"


def is_day(value: str) -> bool:
    return re.fullmatch(DATE, value, re.ASCII) is not None and is_in_reach(value)


def is_https_url(value: str) -> bool:
    try:
        valid = TypeAdapter(AnyUrl).validate_python(value)
    except ValidationError:
        return False
    return valid.scheme == "https" and re.match(r"https://", value) is not None


class Refusal(ValueError):
    def __init__(self, message: str, reason: str | None = None, **details: Any) -> None:
        super().__init__(message)
        self.message = message
        self.reason = reason
        self.details = details


def refusal_in(error: ValidationError) -> str | None:
    causes = (wrong.get("ctx", {}).get("error") for wrong in error.errors())
    return next((cause.message for cause in causes if isinstance(cause, Refusal)), None)


def says(test: Callable[[Any], object], message: str, reason: str | None = None, **details: Any) -> AfterValidator:
    def run(value: Any) -> Any:
        if value is not None:
            try:
                ok = test(value)
            except TypeError:
                ok = False
            if not ok:
                raise Refusal(message, reason, **details)
        return value

    return AfterValidator(run)


def _never_null(value: object) -> object:
    if value is None:
        raise Refusal("Leave this out or give it a value.")
    return value


def text_up_to(longest: int | None = None) -> StringConstraints:
    return StringConstraints(strip_whitespace=True, max_length=longest)


def price_up_to(cents: int, unit: str = "") -> AfterValidator:
    return says(lambda price: price <= cents, f"That price looks too high. The most is ${cents // 100:,}{unit}.", "price_too_high", maxCents=cents)


def _number_from_text(value: object) -> object:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        raise Refusal("Ratings must be numbers, like 3.5.")
    if not isinstance(value, str):
        if not math.isfinite(value):
            raise Refusal("Ratings must be numbers, like 3.5.")
        return value
    written = text.trim(value).replace(",", ".", 1)
    if not written:
        return None
    number = numbers.parse_number(written)
    if math.isnan(number) or math.isinf(number):
        raise Refusal("Ratings must be numbers, like 3.5.")
    return number


def rating(name: str, low: float, high: float, step: float | None = None) -> AfterValidator:
    def run(value: float | None) -> float | None:
        if value is not None and step and not (value / step).is_integer():
            raise Refusal(f"{name} goes in steps of {step:g}.")
        if value is not None and not low <= value <= high:
            raise Refusal(f"{name} is between {low:g} and {high:g}.")
        return value

    return AfterValidator(run)


NEVER_NULL = BeforeValidator(_never_null)
LeftOut = Annotated[T | SkipJsonSchema[None], NEVER_NULL]
BLANK_IS_NONE = AfterValidator(lambda value: value or None)
HTTPS = says(is_https_url, "Use an https:// link")
FROM_TEXT = BeforeValidator(_number_from_text)
TYPED = WithJsonSchema({"anyOf": [{"type": "number"}, {"type": "string"}, {"type": "null"}]})

PersonName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Day = Annotated[str, says(is_day, "Use a date like 2026-12-31"), WithJsonSchema({"type": "string", "format": "date"})]
ClockTime = Annotated[str, says(re.compile(r"([01]\d|2[0-3]):[0-5]\d", re.ASCII).fullmatch, "Use HH:MM"), Field(examples=["18:30"])]
ProfileSlug = Annotated[str, StringConstraints(min_length=1, max_length=40)]
SessionPrice = Annotated[int, Field(ge=0), price_up_to(MAX_SESSION_PRICE_CENTS, " per session")]
Price = Annotated[int, Field(ge=0), price_up_to(MAX_PRICE_CENTS)]
PositivePrice = Annotated[int, says(lambda price: price >= 100, "Minimum is $1"), price_up_to(MAX_PRICE_CENTS)]
Utr = Annotated[float | None, FROM_TEXT, rating("UTR", 1, 16.5), TYPED]
Ntrp = Annotated[float | None, FROM_TEXT, rating("NTRP", 1, 7, 0.5), TYPED]
Wtn = Annotated[float | None, FROM_TEXT, rating("WTN", 1, 40), TYPED]

ShownQuestions = Annotated[
    list[Annotated[str, StringConstraints(min_length=1, max_length=200)]] | None,
    Field(max_length=500, description="What the question showed: each report with its sums. If any of it changed, nothing is recorded."),
]
