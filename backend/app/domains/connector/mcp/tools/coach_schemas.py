from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime
from typing import Annotated, Any, Literal, get_args, get_origin

from pydantic import BaseModel, BeforeValidator, Field, StringConstraints, ValidationError, model_validator

from app.core.bodies import Body
from app.core.errors import fail
from app.core.fields import Refusal

CHECK = "Check this field."

ABSENT: Any = object()

_INSTANT = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$")
_WALL = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
_ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _is_int(value: Any) -> bool:
    return (isinstance(value, int) and not isinstance(value, bool)) or (isinstance(value, float) and value.is_integer())


def checked_int(low: int | None, high: int | None) -> Any:
    def check(value: Any) -> Any:
        if not _is_int(value):
            raise Refusal(CHECK)
        if low is not None and value < low:
            raise Refusal(CHECK)
        if high is not None and value > high:
            raise Refusal(CHECK)
        return value

    return BeforeValidator(check)


def checked_int_step(low: int | None, high: int | None, step: int) -> Any:
    def check(value: Any) -> Any:
        if not _is_int(value):
            raise Refusal(CHECK)
        if low is not None and value < low:
            raise Refusal(CHECK)
        if high is not None and value > high:
            raise Refusal(CHECK)
        if int(value) % step != 0:
            raise Refusal(CHECK)
        return value

    return BeforeValidator(check)


def min_length(limit: int) -> Any:
    return StringConstraints(min_length=limit)


def max_length(limit: int) -> Any:
    return StringConstraints(max_length=limit)


def iso_date_ok(value: Any) -> bool:
    if not isinstance(value, str) or not _ISO_DATE.match(value):
        return False
    try:
        date(int(value[0:4]), int(value[5:7]), int(value[8:10]))
    except ValueError:
        return False
    return True


def iso_datetime_ok(value: Any) -> bool:
    if not isinstance(value, str) or "T" not in value:
        return False
    try:
        parsed = datetime.fromisoformat(value[:-1] + "+00:00" if value.endswith("Z") else value)
    except ValueError:
        return False
    return parsed.tzinfo is not None


def max_items(limit: int) -> Any:
    def check(value: Any) -> Any:
        if not isinstance(value, list) or len(value) > limit:
            raise Refusal(CHECK)
        return value

    return BeforeValidator(check)


def _refuse_unless(test: Any, message: str) -> Any:
    def check(value: Any) -> Any:
        if isinstance(value, str) and not test(value):
            raise Refusal(message)
        return value

    return BeforeValidator(check)


PlainText = str
WallTime = Annotated[str, _refuse_unless(_WALL.search, "Use HH:MM")]
Instant = Annotated[str, _refuse_unless(_INSTANT.search, "Use an ISO time ending in Z")]
IsoDate = Annotated[str, _refuse_unless(iso_date_ok, CHECK)]
IsoDateTime = Annotated[str, _refuse_unless(iso_datetime_ok, CHECK)]


def _plain(value: Any) -> Any:
    if isinstance(value, BaseModel):
        return {name: _plain(item) for name, item in _data(value).items()}
    return [_plain(item) for item in value] if isinstance(value, list) else value


def _data(model: BaseModel) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for name, field in type(model).model_fields.items():
        value = getattr(model, name)
        if value is ABSENT:
            continue
        out[field.alias or name] = _plain(value)
    return out


@dataclass(frozen=True)
class _Complaint:
    path: tuple[Any, ...] = ()
    message: str | None = None


def _display_name(model: type[BaseModel], part: Any) -> Any:
    if not isinstance(part, str):
        return part
    for name, field in model.model_fields.items():
        if part == name or part == field.alias:
            return field.alias or name
    return part


def _child_model(model: type[BaseModel], part: Any) -> type[BaseModel] | None:
    for name, field in model.model_fields.items():
        if part == name or part == field.alias:
            hint = field.annotation
            while get_origin(hint) is Annotated:
                hint = get_args(hint)[0]
            if isinstance(hint, type) and issubclass(hint, BaseModel):
                return hint
            for item in get_args(hint):
                inner = item
                while get_origin(inner) is Annotated:
                    inner = get_args(inner)[0]
                if isinstance(inner, type) and issubclass(inner, BaseModel):
                    return inner
    return None


def _alias_path(model: type[BaseModel], loc: tuple[Any, ...]) -> list[Any]:
    path: list[Any] = []
    scope: type[BaseModel] | None = model
    for part in loc:
        if scope is not None and not isinstance(part, int):
            path.append(_display_name(scope, part))
            scope = _child_model(scope, part)
        else:
            path.append(part)
            scope = None
    return path


def _collect(model: type[BaseModel], error: ValidationError) -> list[_Complaint]:
    found: list[_Complaint] = []
    lumped: set[tuple[Any, ...]] = set()
    for item in error.errors():
        path = _alias_path(model, tuple(item["loc"]))
        given = item.get("ctx") or {}
        denial = given.get("error")
        if isinstance(denial, Refusal):
            found.append(_Complaint(tuple(path), denial.message))
        elif item["type"] == "extra_forbidden":
            if tuple(path[:-1]) not in lumped:
                lumped.add(tuple(path[:-1]))
                found.append(_Complaint(tuple(path[:-1]), None))
        else:
            found.append(_Complaint(tuple(path), None))
    return found


def _ordered(model: type[BaseModel], found: list[_Complaint]) -> list[tuple[list[Any], str]]:
    slots = [field.alias or name for name, field in model.model_fields.items()]
    ranked = sorted(
        found,
        key=lambda item: (0, slots.index(item.path[0]) if item.path[0] in slots else len(slots)) if item.path and isinstance(item.path[0], str) else (1, 0),
    )
    first_seen: dict[tuple[Any, ...], int] = {}
    for item in ranked:
        trail = list(item.path)
        for at, part in enumerate(trail):
            if isinstance(part, int) and not isinstance(part, bool):
                head = tuple(trail[:at])
                if head not in first_seen or part < first_seen[head]:
                    first_seen[head] = part
    kept: list[tuple[list[Any], str]] = []
    for item in ranked:
        trail = list(item.path)
        skip = False
        for at, part in enumerate(trail):
            if isinstance(part, int) and not isinstance(part, bool) and part != first_seen.get(tuple(trail[:at]), part):
                skip = True
                break
        if not skip:
            kept.append((trail, item.message or CHECK))
    return kept


class ObjectSchema:
    def __init__(self, model: type[BaseModel]):
        self.model = model

    def run(self, raw: Any) -> tuple[dict[str, Any] | None, list[tuple[list[Any], str]]]:
        if not isinstance(raw, dict):
            return (None, [([], CHECK)])
        try:
            return (_data(self.model(**raw)), [])
        except ValidationError as error:
            return (None, _ordered(self.model, _collect(self.model, error)))

    def parse(self, raw: Any) -> dict[str, Any]:
        data, issues = self.run(raw)
        if issues:
            raise ValueError(issues)
        return data or {}


def format_issue(path: list[Any], message: str) -> str:
    if not path:
        return message
    return f"{'.'.join(str(part) for part in path)}: {message}"


def parse_input(schema: ObjectSchema, raw: Any) -> dict[str, Any]:
    data, issues = schema.run(raw)
    if issues:
        path, _message = issues[0]
        raise fail.bad_request("Invalid input.", {"reason": "invalid_input", "field": ".".join(str(part) for part in path)})
    return data or {}


class ScheduleList(Body):
    days: Annotated[Any, checked_int(1, 62)] = 14
    offset_days: Annotated[Any, checked_int(-62, 365)] = 0
    from_time: IsoDateTime = Field(default=ABSENT, alias="from")
    to_time: IsoDateTime = Field(default=ABSENT, alias="to")


class StudentsList(Body):
    search: Annotated[str, max_length(80)] = ABSENT
    include_archived: bool = False
    booked: bool = False


class OpenSlots(Body):
    from_date: IsoDate = Field(alias="from")
    to_date: IsoDate = Field(alias="to")
    role: Literal["private", "hitting"] = ABSENT


class Empty(Body):
    pass


class DraftBase(Body):
    thread_id: Annotated[str, min_length(1), max_length(128)]
    body: Annotated[str, min_length(1), max_length(4000)]
    mentions: list[PlainText] = ABSENT
    mention_spans: Any = ABSENT


class DraftInput(DraftBase):
    pass


class SendInput(DraftBase):
    draft_id: Annotated[str, min_length(1), max_length(2000)]


class HoursBlock(Body):
    weekday: Annotated[Any, checked_int(0, 6)]
    start_time: WallTime
    end_time: WallTime
    court_id: Annotated[str, min_length(1), max_length(100)] | None = ABSENT


class AvailabilitySet(Body):
    hours: Annotated[list[HoursBlock], max_items(70)]
    gap_minutes: Annotated[Any, checked_int_step(0, 175, 5)] = ABSENT


class LessonCreate(Body):
    kind: Literal["private", "group", "hitting"]
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)] = ABSENT
    price_cents: Annotated[Any, checked_int(0, None)] = ABSENT
    capacity: Annotated[Any, checked_int(1, 40)] = ABSENT
    start_date: IsoDate
    start_time: WallTime
    duration_minutes: Annotated[Any, checked_int(15, 480)]
    weekdays: Annotated[list[Annotated[Any, checked_int(0, 6)]], max_items(7)] = ABSENT
    court_id: Annotated[str, min_length(1), max_length(100)] = ABSENT


class LessonReschedule(Body):
    session_id: Annotated[str, min_length(1), max_length(128)]
    date: IsoDate = ABSENT
    start_time: WallTime = ABSENT
    duration_minutes: Annotated[Any, checked_int(15, 480)] = ABSENT

    @model_validator(mode="after")
    def _change_one(self) -> LessonReschedule:
        if self.date is ABSENT and self.start_time is ABSENT and self.duration_minutes is ABSENT:
            raise Refusal("Change at least one of date, startTime or durationMinutes.")
        return self


class TimeAdd(Body):
    date: IsoDate
    starts_at: Instant
    ends_at: Instant
    recurrence: Literal["once", "weekly"]
    court_id: Annotated[str, min_length(1), max_length(100)] = ABSENT
    role: Literal["private", "hitting"] = ABSENT


class TimeBlock(Body):
    date: IsoDate
    starts_at: Instant
    ends_at: Instant
    recurrence: Literal["once", "weekly"]
    until: IsoDate | None = ABSENT
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ABSENT
    role: Literal["private", "hitting"] = ABSENT


schedule_list_input = ObjectSchema(ScheduleList)
students_list_input = ObjectSchema(StudentsList)
open_slots_input = ObjectSchema(OpenSlots)
empty_input = ObjectSchema(Empty)
draft_input = ObjectSchema(DraftInput)
send_input = ObjectSchema(SendInput)
hours_block_input = ObjectSchema(HoursBlock)
availability_set_input = ObjectSchema(AvailabilitySet)
lesson_create_input = ObjectSchema(LessonCreate)
lesson_reschedule_input = ObjectSchema(LessonReschedule)
time_add_input = ObjectSchema(TimeAdd)
time_block_input = ObjectSchema(TimeBlock)
