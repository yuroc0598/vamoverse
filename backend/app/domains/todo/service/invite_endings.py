from __future__ import annotations

from typing import Any

from app.core import clock
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.core.text import fill
from app.domains.todo.repo import todo_completion as repo
from app.shared import time as time_
from app.shared.names import first_name
from app.shared.wording import TODO_LIST_COPY, TODO_THREAD_COPY

INVITE_END_COPY = {
    "accept": {"coach": "{kid} accepted"},
    "decline": {"coach": "{kid} declined"},
    "cancel": {"family": "{coach} cancelled this invite", "coach": "You cancelled this invite"},
    "expire": {"family": "This invite expired", "coach": "This invite expired"},
    "block": {"family": "This invite is no longer available", "coach": "This invite is no longer available"},
    "event_cancelled": {"family": "{camp} was cancelled{rest}", "coach": "{camp} was cancelled{rest}"},
}

INVITE_END_COMMAND = {
    "accept": "bookings.acceptInvite",
    "decline": "bookings.declineInvite",
    "cancel": "bookings.cancel",
    "expire": "bookings.expire",
    "block": "chat.block",
    "event_cancelled": "events.eventCancelled",
}


def _when(at: Any, tz: str) -> str:
    return time_.format_date_time(at, tz)


async def write_invite_ended(t: Db, ending: str, *, booking_id: str | None = None, registration_id: str | None = None, sides: str = "both") -> None:
    row = None
    if booking_id is not None:
        row = await maybe_one(t, repo.INVITE_END_BOOKING, [booking_id])
    elif registration_id is not None:
        row = await maybe_one(t, repo.INVITE_END_REG, [registration_id])
    if row is None:
        return
    copy = INVITE_END_COPY[ending]
    coach = first_name(row["coachName"] or "")
    kid = first_name(row["playerName"] or "")
    who = TODO_LIST_COPY["you"] if row["self"] else kid
    if booking_id is not None:
        day = _when(row["startsAt"], row["timezone"])
        family = {
            "item_id": f"invite:{row['id']}",
            "kind": "invite",
            "title": fill(TODO_THREAD_COPY["invited"], coach=coach, who=who, title=row["title"]),
            "context": day,
            "detail": fill(TODO_LIST_COPY["invited"], coach=row["coachName"], who=who, title=row["title"], when=day),
            "path": f"/b/{row['id']}",
            "at": clock.iso(row["startsAt"]),
        }
        coach_row = {
            "item_id": f"invite:{row['id']}",
            "kind": "invite",
            "title": f"{kid} was invited to {row['title']}",
            "context": day,
            "detail": "",
            "path": f"/b/{row['id']}",
            "at": clock.iso(row["startsAt"]),
        }
    else:
        opened = f"A spot opened in {row['title']}{'' if row['self'] else f' for {kid}'}"
        asked = f"{row['coachName']} invited you to {row['title']}{'' if row['self'] else f' for {kid}'}"
        family = {
            "item_id": f"event_invite:{row['id']}",
            "kind": "event_invite",
            "title": opened if row["waited"] else f"{coach} invited {'you' if row['self'] else kid} to {row['title']}",
            "context": row["title"],
            "detail": f"{opened if row['waited'] else asked}.",
            "path": f"/e/{row['eventId']}?option={row['optionId']}",
            "at": clock.iso(clock.now()),
        }
        coach_row = {
            "item_id": f"event_invite:{row['id']}",
            "kind": "event_invite",
            "title": f"{kid} was invited to {row['title']}",
            "context": row["title"],
            "detail": "",
            "path": f"/e/{row['eventId']}?option={row['optionId']}",
            "at": clock.iso(clock.now()),
        }
    if ending == "block":
        family["title"] = f"An invite to {row['title']}"
        family["detail"] = ""
        coach_row["title"] = f"An invite to {row['title']}"
    command = INVITE_END_COMMAND[ending]
    rest = "." if ending == "event_cancelled" and row.get("dayCount") == 1 else ". No days remain." if ending == "event_cancelled" else ""
    camp = row["title"] if ending == "event_cancelled" else ""
    if sides in ("both", "family") and "family" in copy:
        await t.query(
            repo.RECORD_COMPLETION,
            [row["bookedBy"], codec.text([{**family, "outcome": fill(copy["family"], coach=coach, camp=camp, rest=rest)}]), command],
        )
    if sides in ("both", "coach") and "coach" in copy:
        await t.query(
            repo.RECORD_COMPLETION,
            [row["coachUserId"], codec.text([{**coach_row, "outcome": fill(copy["coach"], kid=kid, camp=camp, rest=rest)}]), command],
        )
