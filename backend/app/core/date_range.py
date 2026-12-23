from datetime import datetime, timedelta
from typing import Annotated, Any, Self

from pydantic import Field, PrivateAttr, model_validator

from app.core import clock
from app.core.schemas import Input, IsoInstant, Num, Opt, maximum, minimum, refuse, whole


class DateRange(Input):
    from_: Opt[IsoInstant] = Field(default=None, alias="from")
    to: Opt[IsoInstant] = None
    days: Annotated[int, Num(whole, minimum(1), maximum(62))] = 14
    offset_days: Annotated[int, Num(whole, minimum(-62), maximum(365))] = 0
    _start: datetime = PrivateAttr()
    _end: datetime = PrivateAttr()

    @model_validator(mode="after")
    def _at_most_62_days(self) -> Self:
        if self.from_ and self.to:
            self._start, self._end = (clock.to_ms(datetime.fromisoformat(at)) for at in (self.from_, self.to))
        else:
            self._start = clock.business_now() + timedelta(days=self.offset_days, hours=-2)
            self._end = self._start + timedelta(days=self.days)
        if not timedelta(0) < self._end - self._start <= timedelta(days=62):
            refuse("Range must be 1–62 days")
        return self

    @property
    def start(self) -> datetime:
        return self._start

    @property
    def end(self) -> datetime:
        return self._end

    def plain(self) -> dict[str, Any]:
        return {"from": clock.iso(self._start), "to": clock.iso(self._end)}
