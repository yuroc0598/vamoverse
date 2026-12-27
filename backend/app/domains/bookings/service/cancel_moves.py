from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
from importlib import import_module
from typing import TYPE_CHECKING

from app.domains.bookings.service.records import add_effects

if TYPE_CHECKING:
    from collections.abc import Iterator

    from app.core.db import Db
    from app.domains.bookings.types import Booking
    from app.domains.settlement.types import Effects

_IN_END_REQUESTS: ContextVar[bool] = ContextVar("cancelling_in_end_requests", default=False)


@contextmanager
def without_end_requests() -> Iterator[None]:
    token = _IN_END_REQUESTS.set(True)
    try:
        yield
    finally:
        _IN_END_REQUESTS.reset(token)


async def end_requests_for_cancel(t: Db, effects: Effects, booking: Booking | None, session_id: str | None, ended_by: str) -> None:
    if _IN_END_REQUESTS.get():
        return
    token = _IN_END_REQUESTS.set(True)
    try:
        end_open = import_module("app.domains.bookings.service.move_cancel").end_open_requests
        add_effects(effects, await end_open(t, booking=booking, session_id=session_id, ended_by_user_id=ended_by))
    finally:
        _IN_END_REQUESTS.reset(token)
