from datetime import datetime
from typing import Any

from app.core.db import Db, maybe_one
from app.core.ids import next_message_id
from app.core.text import fill
from app.domains.chat.repo import system as repo
from app.domains.chat.service.invite_lines import plain_title
from app.domains.chat.service.threads import direct_thread
from app.domains.chat.service.updates import post_update
from app.domains.chat.types import BookedBatch, PostUpdateInput
from app.shared import time_display
from app.shared.names import first_name
from app.shared.wording import MESSAGE_COPY


def _item(kind: str, title: str, kid: str, junior: bool) -> str:
    if kind == "private":
        return f"{kid}’s private lesson" if junior else "a private lesson"
    if kind == "hitting":
        return f"{kid}’s paid hitting" if junior else "paid hitting"
    if junior:
        return f"{kid}’s spot in {title}"
    return f"a spot in {title}"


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
    if thread_id is None:
        return
    await t.query(repo.INSERT_SYSTEM_MESSAGE, [next_message_id(), thread_id, body, kind])
    await t.query(repo.TOUCH_CONVO, [thread_id])


async def post_system_message(t: Db, booked: BookedBatch) -> None:
    if not booked["bookingIds"]:
        return
    rows = await t.query(
        repo.BOOKING_ROWS,
        [booked["bookingIds"]],
    )
    done: set[str] = set()
    checked: set[str] = set()
    threadless: set[str] = set()
    for r in rows:
        key = f"{r['providerId']}:{r['familyUserId']}:{r['offeringId']}"
        if key in done:
            continue
        done.add(key)
        fam = f"{r['providerId']}:{r['familyUserId']}"
        if fam not in checked:
            checked.add(fam)
            if not await _existing_thread(t, r["providerId"], r["familyUserId"]):
                threadless.add(fam)
        if fam not in threadless:
            continue
        thread_id = await direct_thread(t, r["providerId"], r["familyUserId"])
        if thread_id is None:
            continue
        coach: Any = await maybe_one(t, repo.COACH_NAME, [r["providerId"]])
        coach_name = first_name(coach["name"])
        group = [x for x in rows if f"{x['providerId']}:{x['familyUserId']}:{x['offeringId']}" == key]
        first = group[0]
        junior = first["guardian"] is not None
        kid = first_name(first["who"]) if junior else ""
        users = await t.query(repo.FAMILY_NAME, [first["familyUserId"]])
        family = first_name(users[0]["name"]) if users else kid
        payload: PostUpdateInput = {
            "kind": "booking_confirmed",
            "eventKey": f"booking_confirmed:{first['bookingId']}:confirmed",
            "actor": "coach" if first["familyUserId"] == coach["userId"] else "family",
            "target": {"direct": {"providerId": first["providerId"], "familyUserId": first["familyUserId"]}},
            "params": {
                "family": family,
                "item": _item(first["kind"], first["title"], kid, junior),
                "coach": coach_name,
                "when": _short_when(first["startsAt"], first["timezone"]),
                "familyId": first["familyUserId"],
                "coachId": coach["userId"],
                **({"kid": kid, "kidId": first["playerId"]} if junior else {}),
                **({"title": plain_title(first["title"])} if first["kind"] == "group" else {}),
                **({"spotKid": "1"} if junior and first["kind"] == "group" else {}),
            },
            "subject": {"type": "booking", "id": first["bookingId"]},
        }
        await post_update(t, payload)
        await t.query(repo.TOUCH_CONVO, [thread_id])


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
