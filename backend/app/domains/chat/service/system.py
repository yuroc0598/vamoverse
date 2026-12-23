from datetime import datetime
from typing import Any

from app.core.db import Db, maybe_one
from app.core.ids import new_id
from app.core.text import fill
from app.domains.chat.repo import system as repo
from app.domains.chat.service.threads import direct_thread
from app.domains.chat.types import BookedBatch
from app.shared import time_display
from app.shared.names import first_name
from app.shared.wording import MESSAGE_COPY


def _short_when(starts_at: datetime, time_zone: str) -> str:
    date = time_display.format_date_time(starts_at, time_zone, {"hour": None, "minute": None})
    clock = time_display.format_time(starts_at, time_zone).replace(" ", " ").replace(" ", " ").replace(":00 ", " ")
    return f"{date} at {clock}"


async def _coach_first_name(t: Db, provider_id: str) -> str:
    row: Any = await maybe_one(t, repo.COACH_NAME, [provider_id])
    return first_name(row["name"])


async def _existing_thread(t: Db, provider_id: str, family_user_id: str) -> str | None:
    row: Any = await maybe_one(t, repo.EXISTING_THREAD, [provider_id, family_user_id])
    return row["id"] if row else None


async def _create_with_line(t: Db, provider_id: str, family_user_id: str, kind: str, body: str) -> None:
    thread_id = await direct_thread(t, provider_id, family_user_id)
    await t.query(repo.INSERT_SYSTEM_MESSAGE, [new_id("msg"), thread_id, body, kind])
    await t.query(repo.TOUCH_CONVO, [thread_id])


async def post_system_message(t: Db, booked: BookedBatch) -> None:
    if not booked["bookingIds"]:
        return
    rows = await t.query(
        repo.BOOKING_ROWS,
        [booked["bookingIds"]],
    )
    done: set[str] = set()
    for r in rows:
        key = f"{r['providerId']}:{r['familyUserId']}"
        if key in done:
            continue
        done.add(key)
        if await _existing_thread(t, r["providerId"], r["familyUserId"]):
            continue
        group = [x for x in rows if f"{x['providerId']}:{x['familyUserId']}" == key]
        who = MESSAGE_COPY["listAnd"].join(_unique(first_name(x["who"]) for x in group))
        what = f"a {MESSAGE_COPY['sysWhat'][r['kind']].removeprefix('a ')}"
        body = fill(
            MESSAGE_COPY["sysBooked"],
            who=who,
            what=what,
            coach=await _coach_first_name(t, r["providerId"]),
            when=_short_when(r["startsAt"], r["timezone"]),
        )
        await _create_with_line(t, r["providerId"], r["familyUserId"], "booked", body)


def _unique(values: Any) -> list[str]:
    return list(dict.fromkeys(values))


async def post_joined(t: Db, provider_id: str, family_user_id: str, family_name: str) -> None:
    if await _existing_thread(t, provider_id, family_user_id):
        return
    await _create_with_line(
        t,
        provider_id,
        family_user_id,
        "joined",
        fill(MESSAGE_COPY["sysJoined"], who=first_name(family_name), coach=await _coach_first_name(t, provider_id)),
    )
