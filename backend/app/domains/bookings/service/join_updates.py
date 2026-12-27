from __future__ import annotations

from importlib import import_module
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.core.db import Db


async def announce_join(t: Db, booking_id: str) -> None:
    try:
        joins = import_module("app.domains.chat.service.joins")
    except ModuleNotFoundError as exc:
        if exc.name != "app.domains.chat.service.joins":
            raise
        return
    post_join = getattr(joins, "post_join", None)
    if post_join is not None:
        await post_join(t, booking_id)
