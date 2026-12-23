from __future__ import annotations

import re
from typing import TYPE_CHECKING

from app.core import text
from app.core.db import Db, maybe_one
from app.domains.bookings.repo import confirmation as repo
from app.domains.bookings.service.headline import NEUTRAL_BOOKED
from app.shared.names import first_name
from app.shared.time import ambiguous_offset_text, format_date_time
from app.shared.wording import BOOKING_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import BookingHeadline, ConfirmationCtx
    from app.domains.schedule.types import SessionView

CONFIRMATION_TITLE_MAX = 100

_FILL = re.compile(r"\{(child|coach|when)\}")


def fill_line(template: str, values: dict[str, str]) -> str:
    return _FILL.sub(lambda m: values[m.group(1)], template)


async def confirmation_title_for(db: Db, actor: Actor, ctx: ConfirmationCtx) -> str | None:
    booking = ctx["booking"]
    session: SessionView = ctx["session"]
    if ctx["access"] != "owner" or ctx["grouped"] or ctx["claimOpen"]:
        return None
    headline: BookingHeadline = ctx["headline"]
    if booking["status"] != "confirmed" or headline["title"] != NEUTRAL_BOOKED:
        return None
    if not booking["playerId"]:
        return None
    child = await maybe_one(db, repo.CHILD, [booking["playerId"], actor["userId"]])
    if child is None:
        return None
    name = text.trim(booking["playerName"])
    coach = first_name(session["providerName"])
    if not name or not coach:
        return None
    siblings = await db.query(repo.SIBLINGS, [actor["userId"], booking["playerId"]])
    shared = any(first_name(s["name"]).lower() == first_name(name).lower() for s in siblings)
    offset = ambiguous_offset_text(session["startsAt"], session["timezone"])
    day = format_date_time(session["startsAt"], session["timezone"], {"month": None, "day": None})
    title = fill_line(
        BOOKING_COPY["bookedWithCoach"], {"child": name if shared else first_name(name), "coach": coach, "when": f"{day} {offset}" if offset else day}
    )
    return None if len(title) > CONFIRMATION_TITLE_MAX else title
