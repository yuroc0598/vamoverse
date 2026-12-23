from collections.abc import Iterator
from typing import Any, Literal, get_args, get_origin

from pydantic import BaseModel

from app.core.schemas import Input


def _bodies(kind: Any) -> Iterator[type[BaseModel]]:
    if isinstance(kind, type) and issubclass(kind, BaseModel):
        yield kind
    for part in get_args(kind):
        yield from _bodies(part)


def _suits(body: type[BaseModel], data: Input) -> bool:
    marks = {name: get_args(field.annotation) for name, field in body.model_fields.items() if get_origin(field.annotation) is Literal}
    return data.model_fields_set <= body.model_fields.keys() and all(getattr(data, name, None) in allowed for name, allowed in marks.items())


def _moved(value: Any, kind: Any) -> Any:
    if isinstance(value, list):
        return [_moved(item, kind) for item in value]
    if not isinstance(value, Input):
        return value
    body = next((body for body in _bodies(kind) if _suits(body, value)), None)
    return adopt(body, value) if body else value


def adopt[B: BaseModel](body: type[B], data: Input) -> B:
    given = data.model_fields_set & body.model_fields.keys()
    return body.model_construct(given, **{name: _moved(getattr(data, name), body.model_fields[name].annotation) for name in given})
