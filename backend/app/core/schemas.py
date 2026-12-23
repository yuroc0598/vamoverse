import math
import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from dataclasses import field as dc_field
from typing import Annotated, Any, Literal, Self, TypeVar, get_args

from pydantic import BaseModel, BeforeValidator, ConfigDict, GetCoreSchemaHandler, ValidationError, model_validator
from pydantic.alias_generators import to_camel
from pydantic_core import CoreSchema, PydanticUndefined, core_schema

from app.core import numbers, text
from app.core.fields import DATE, MAX_PRICE_CENTS, MAX_SAFE, MAX_SESSION_PRICE_CENTS, TIME, is_https_url
from app.core.issues import Issue, issues_of, refuse, refuse_all, refuse_type
from app.shared.time import is_valid_time_zone


@dataclass(frozen=True)
class Check:
    test: Callable[[Any], bool] | None = None
    change: Callable[[Any], Any] | None = None
    message: str | None = None
    params: Mapping[str, Any] = dc_field(default_factory=dict)
    stops: Callable[[Any], bool] | None = None
    final: bool = False
    length: bool = False
    most: bool = False


def _size(value: Any) -> Any:
    return text.code_points(value) if isinstance(value, str) else len(value) if isinstance(value, list) else value


trim = Check(change=text.trim)
lower = Check(change=str.lower)
whole = Check(test=lambda v: isinstance(v, int) and abs(v) <= MAX_SAFE, stops=lambda v: not isinstance(v, int))
blank_to_none = Check(change=lambda v: v or None, final=True)


def minimum(limit: float, message: str | None = None) -> Check:
    return Check(test=lambda v: _size(v) >= limit, message=message, length=True)


def maximum(limit: float, message: str | None = None) -> Check:
    return Check(test=lambda v: _size(v) <= limit, message=message, length=True, most=True)


def exactly(size: int, message: str | None = None) -> Check:
    return Check(test=lambda v: _size(v) == size, message=message, length=True)


def pattern(expression: str | re.Pattern[str], message: str | None = None) -> Check:
    compiled = re.compile(expression, re.ASCII) if isinstance(expression, str) else expression
    return Check(test=lambda v: compiled.search(v) is not None, message=message)


def multiple_of(step: float, message: str | None = None) -> Check:
    return Check(test=lambda v: math.isclose(v / step, numbers.round_half_up(v / step), rel_tol=0, abs_tol=1e-9), message=message)


def rule(test: Callable[[Any], bool], message: str | None = None, **params: Any) -> Check:
    return Check(test=test, message=message, params=params)


def change(run: Callable[[Any], Any]) -> Check:
    return Check(change=run, final=True)


distinct = change(lambda v: list(dict.fromkeys(v)) if v else None)
sorted_distinct = change(lambda v: sorted(set(v)) if v else None)


def _checked(value: Any, checks: Sequence[Check]) -> Any:
    issues: list[Issue] = []
    for check in checks:
        if check.final:
            if issues:
                break
            value = check.change(value) if check.change else value
        elif check.change:
            value = check.change(value)
        elif check.test and not check.test(value):
            stop = check.stops is not None and check.stops(value)
            issues.append(Issue(check.message, (), check.params, hard=stop))
            if stop:
                break
    if issues:
        refuse_all(issues)
    return value


def _wrong_lengths(value: str | list[Any], checks: Sequence[Check]) -> list[Issue]:
    return [Issue(check.message, (), check.params) for check in checks if check.length and check.test and not check.test(value)]


class _Rules:
    def __init__(self, *checks: Check, error: str | None = None, always: bool | None = None):
        self.checks = checks
        self.error = error
        self.always = any(check is blank_to_none for check in checks) if always is None else always

    def accepts(self, value: Any) -> Any:
        raise NotImplementedError

    def _validate(self, value: Any, nullable: bool) -> Any:
        if value is None and nullable:
            return None
        return _checked(self.accepts(value), self.checks)

    def __get_pydantic_core_schema__(self, source: Any, handler: GetCoreSchemaHandler) -> CoreSchema:
        nullable = type(None) in get_args(source)
        return core_schema.no_info_plain_validator_function(lambda value: self._validate(value, nullable))


class Text(_Rules):
    def accepts(self, value: Any) -> str:
        if not isinstance(value, str):
            refuse_all([Issue(self.error, hard=True), *(_wrong_lengths(value, self.checks) if isinstance(value, list) else [])])
        return value


class Num(_Rules):
    def accepts(self, value: Any) -> int | float:
        if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value):
            refuse_type(self.error)
        return int(value) if isinstance(value, float) and value.is_integer() else value


class Items(_Rules):
    def __get_pydantic_core_schema__(self, source: Any, handler: GetCoreSchemaHandler) -> CoreSchema:
        def run(value: Any, inner: Any) -> Any:
            too_many = _wrong_lengths(value, [check for check in self.checks if check.most]) if isinstance(value, list) else []
            if too_many:
                refuse_all([replace(too_many[0], hard=True)])
            try:
                items = inner(value)
                return _checked(items, [check for check in self.checks if check.final] if items is None else self.checks)
            except ValidationError as error:
                lengths = _wrong_lengths(value, self.checks) if isinstance(value, list | str) else []
                if not lengths:
                    raise
                refuse_all([*issues_of(error, value), *lengths])

        return core_schema.no_info_wrap_validator_function(run, handler(source))


class OnError:
    def __init__(self, message: str):
        self.message = message

    def __get_pydantic_core_schema__(self, source: Any, handler: GetCoreSchemaHandler) -> CoreSchema:
        def run(value: Any, inner: Any) -> Any:
            try:
                return inner(value)
            except ValidationError:
                refuse(self.message)

        return core_schema.no_info_wrap_validator_function(run, handler(source))


class SameType:
    def __get_pydantic_core_schema__(self, source: Any, handler: GetCoreSchemaHandler) -> CoreSchema:
        def run(value: Any) -> Any:
            same = any(value == item and isinstance(value, bool) == isinstance(item, bool) for item in get_args(source))
            return value if same else refuse_type()

        return core_schema.no_info_before_validator_function(run, handler(source))


class Always:
    always = True


def _not_null(value: Any) -> Any:
    return refuse_type() if value is None else value


T = TypeVar("T")
Yes = Annotated[Literal[True], SameType()]
Opt = Annotated[T | None, BeforeValidator(_not_null)]


class Input(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, strict=True, extra="ignore", arbitrary_types_allowed=True)

    def given(self, name: str) -> bool:
        return name in self.model_fields_set

    def plain(self) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for name, field in type(self).model_fields.items():
            always = any(getattr(rules, "always", False) for rules in field.metadata) or field.default not in (None, PydanticUndefined)
            if always or name in self.model_fields_set:
                out[field.alias or name] = _plain(getattr(self, name))
        return out


class RuledInput(Input):
    @classmethod
    def across(cls, data: Mapping[str, Any]) -> Sequence[Issue]:
        raise NotImplementedError

    @model_validator(mode="wrap")
    @classmethod
    def _check_across(cls, value: Any, handler: Callable[[Any], Self]) -> Self:
        try:
            model = handler(value)
        except ValidationError as error:
            issues = issues_of(error, value)
            if any(issue.hard for issue in issues):
                raise
            refuse_all([*issues, *cls.across(value)])
        if broken := cls.across(model.plain()):
            refuse_all(broken)
        return model


class StrictInput(Input):
    model_config = ConfigDict(extra="forbid")


def _plain(value: Any) -> Any:
    if isinstance(value, Input):
        return value.plain()
    return [_plain(item) for item in value] if isinstance(value, list) else value


IsoDate = Annotated[str, Text(pattern(rf"\A{DATE}\Z"))]
IsoInstant = Annotated[str, Text(pattern(rf"\A{DATE}T{TIME}(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)\Z"))]
WallTime = Annotated[str, Text(pattern(r"\A([01]\d|2[0-3]):[0-5]\d\Z", "Use HH:MM"))]
PersonName = Annotated[str, Text(trim, minimum(1, "Required"), maximum(80))]
TimeZone = Annotated[str, Text(rule(is_valid_time_zone, "Unknown time zone"))]
ProfileSlug = Annotated[str, Text(minimum(1), maximum(40))]


class HttpsLink:
    always = True

    def __init__(self, *checks: Check, message: str = "Use an https:// link"):
        self.checks = checks
        self.message = message

    def _validate(self, value: Any) -> str | None:
        if value is None or (isinstance(value, str) and text.is_blank(value)):
            return None
        if not isinstance(value, str):
            refuse_type(self.message)
        if not is_https_url(link := re.sub(r"[\t\n\r]", "", text.trim(value))):
            refuse(self.message)
        return _checked(link, self.checks)

    def __get_pydantic_core_schema__(self, source: Any, handler: GetCoreSchemaHandler) -> CoreSchema:
        return core_schema.no_info_plain_validator_function(self._validate)


def price_up_to(max_cents: int, unit: str) -> tuple[Check, ...]:
    message = f"That price looks too high. The most is ${max_cents // 100:,}{unit}."
    return whole, minimum(0), rule(lambda v: v <= max_cents, message, reason="price_too_high", maxCents=max_cents)


SessionPrice = Annotated[int, Num(*price_up_to(MAX_SESSION_PRICE_CENTS, " per session"))]
Price = Annotated[int, Num(*price_up_to(MAX_PRICE_CENTS, ""))]
PositivePrice = Annotated[int, Num(*price_up_to(MAX_PRICE_CENTS, ""), minimum(100, "Minimum is $1"))]


class Rating(_Rules):
    def __init__(self, name: str, low: float, high: float, step: float | None = None):
        steps = [multiple_of(step, f"{name} goes in steps of {step:g}.")] if step else []
        limits = f"{name} is between {low:g} and {high:g}."
        super().__init__(*steps, minimum(low, limits), maximum(high, limits), error="Ratings must be numbers, like 3.5.")

    def _validate(self, value: Any, _nullable: bool) -> Any:
        if isinstance(value, str):
            value = text.trim(value).replace(",", ".", 1)
            value = None if value == "" else numbers.parse_number(value)
        return super()._validate(value, True)

    def accepts(self, value: Any) -> int | float:
        return Num(error=self.error).accepts(value)


UtrRating = Annotated[float | None, Rating("UTR", 1, 16.5)]
NtrpRating = Annotated[float | None, Rating("NTRP", 1, 7, 0.5)]
WtnRating = Annotated[float | None, Rating("WTN", 1, 40)]
