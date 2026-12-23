from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core.db import Db
from app.core.text import fill
from app.domains.bookings.repo import waitlist_preview as repo
from app.shared.format import name_list
from app.shared.wording import WAITLIST_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import MovingEntry, MovingIn


async def moving_in(t: Db, table: Literal["bookings", "event_registrations"], before: list[MovingEntry]) -> MovingIn:
    if not before:
        return {"names": [], "text": None}
    moved = {r["id"] for r in await t.query(repo.moving_in_sql(table), [[b["id"] for b in before]])}
    names = [b["name"] for b in before if b["id"] in moved]
    if not names:
        return {"names": names, "text": None}
    template = WAITLIST_COPY["movingInOne"] if len(names) == 1 else WAITLIST_COPY["movingInMany"]
    return {"names": names, "text": fill(template, names=name_list(names))}
