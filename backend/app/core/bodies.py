from typing import Any, TypedDict

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class Body(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid", strict=True)

    def given(self) -> dict[str, Any]:
        return self.model_dump(by_alias=True, exclude_unset=True)


class Complete[T](TypedDict):
    items: list[T]


class Page[T](TypedDict):
    items: list[T]
    nextCursor: str | None


class PastMonth(TypedDict):
    year: int
    month: int
    count: int


class PastPage[T](TypedDict):
    items: list[T]
    nextCursor: str | None
    months: list[PastMonth]
