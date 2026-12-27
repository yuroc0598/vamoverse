from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.ids import next_message_id
from app.domains.chat.repo import class_mode as repo
from app.domains.chat.repo import system as system_repo
from app.domains.chat.service.class_texts import CLASS_CHAT_COPY
from app.domains.chat.service.threads import create_thread_rows_in_tx, session_thread
from app.domains.chat.types import Convo
from app.shared.time_base import zone_info


def weeks_archived(civil_date: date | str, weeks: int | None, today: date) -> bool:
    day = civil_date if isinstance(civil_date, date) else date.fromisoformat(civil_date)
    return weeks is not None and day + timedelta(weeks=weeks) < today


def _today_in(timezone: str, now: datetime) -> date:
    return now.astimezone(zone_info(timezone)).date()


async def offering_chat_row(db: Db, offering_id: str) -> Any | None:
    return await maybe_one(db, repo.OFFERING_CHAT, [offering_id])


async def ensure_series_chat(t: Db, offering: Any, *, stamp: bool = True) -> str:
    found: Any = await maybe_one(t, repo.SERIES_FIND, [offering["id"]])
    if found:
        return found["id"]
    thread_id = await create_thread_rows_in_tx(
        t,
        {
            "kind": "offering",
            "providerId": offering["providerId"],
            "title": offering["title"],
            "audience": offering["audience"],
            "column": "offering_id",
            "value": offering["id"],
        },
    )
    if stamp:
        await t.query(system_repo.TOUCH_CONVO, [thread_id])
    return thread_id


async def backfill_series_chats(db: Db) -> int:
    rows = await db.query(repo.OFFERINGS_WITHOUT_SERIES)
    made = 0
    for offering in rows:
        async with tx() as t:
            found: Any = await maybe_one(t, repo.SERIES_FIND, [offering["id"]])
            if found:
                continue
            await ensure_series_chat(t, offering, stamp=False)
            made += 1
    return made


async def _ensure_date_chat(t: Db, offering: Any, session: Any) -> tuple[str, bool]:
    found: Any = await maybe_one(t, repo.SESSION_CHAT_FIND, [session["id"]])
    if found:
        return found["id"], False
    thread_id = await session_thread(
        t,
        {
            "id": session["id"],
            "offeringId": offering["id"],
            "providerId": offering["providerId"],
            "title": session.get("title") or offering["title"],
            "audience": session.get("audience") or offering["audience"],
            "startsAt": session["startsAt"],
            "timezone": session.get("timezone") or offering["timezone"],
        },
    )
    return thread_id, True


async def handle_offering_published(t: Db, event: dict[str, Any]) -> dict[str, Any]:
    if event.get("kind") != "offering.published" or not event.get("offeringId"):
        raise fail.bad_request("That event is not an offering being published.", {"reason": "event_invalid"})
    offering = await offering_chat_row(t, event["offeringId"])
    if not offering:
        raise fail.not_found("Group")
    mode = event["chatMode"] if "chatMode" in event else offering["chatMode"]
    weeks = event["archiveAfterWeeks"] if "archiveAfterWeeks" in event else offering["archiveWeeks"]
    if mode != offering["chatMode"] or weeks != offering["archiveWeeks"]:
        await t.query(repo.OFFERING_CHAT_SET, [offering["id"], mode, weeks])
        offering = await offering_chat_row(t, event["offeringId"])
        assert offering is not None
    if offering["kind"] not in ("group", "semi_private"):
        return {"threadId": None, "createdThreadIds": []}
    created: list[str] = []
    found: Any = await maybe_one(t, repo.SERIES_FIND, [offering["id"]])
    thread_id = found["id"] if found else await ensure_series_chat(t, offering)
    if not found:
        created.append(thread_id)
    if mode == "dates":
        now = clock.business_now()
        for session in await t.query(repo.COMING_SESSIONS, [offering["id"], now]):
            made_id, made = await _ensure_date_chat(t, offering, session)
            if made:
                created.append(made_id)
    return {"threadId": thread_id, "createdThreadIds": created}


async def _post_mode_line(t: Db, thread_id: str, coach_user_id: str, template: str) -> None:
    await t.query(repo.CLASS_MODE_LINE, [next_message_id(), thread_id, coach_user_id, template])
    await t.query(system_repo.TOUCH_CONVO, [thread_id])


async def apply_offering_chat(db: Db, provider_id: str, offering_id: str, changes: Any) -> dict[str, Any]:
    given = changes.model_fields_set
    async with tx() as t:
        offering = await offering_chat_row(t, offering_id)
        if not offering or offering["providerId"] != provider_id:
            raise fail.not_found("Group")
        mode = changes.chat if "chat" in given else offering["chatMode"]
        weeks = changes.archive_after_weeks if "archive_after_weeks" in given else offering["archiveWeeks"]
        if mode != offering["chatMode"] or weeks != offering["archiveWeeks"]:
            await t.query(repo.OFFERING_CHAT_SET, [offering["id"], mode, weeks])
        if offering["kind"] not in ("group", "semi_private") or mode == offering["chatMode"]:
            return {"mode": mode, "createdThreadIds": []}
        provider: Any = await maybe_one(t, repo.PROVIDER_USER, [provider_id])
        sender = provider["userId"] if provider else None
        created: list[str] = []
        found: Any = await maybe_one(t, repo.SERIES_FIND, [offering["id"]])
        thread_id = found["id"] if found else await ensure_series_chat(t, offering)
        if not found:
            created.append(thread_id)
        if mode == "dates":
            now = clock.business_now()
            for session in await t.query(repo.COMING_SESSIONS, [offering["id"], now]):
                made_id, made = await _ensure_date_chat(t, offering, session)
                if made:
                    created.append(made_id)
            if sender:
                await _post_mode_line(t, thread_id, sender, CLASS_CHAT_COPY["toDates"])
        elif sender:
            await _post_mode_line(t, thread_id, sender, CLASS_CHAT_COPY["toOne"])
        return {"mode": mode, "createdThreadIds": created}


async def is_date_chat_archived(db: Db, convo: Convo, now: datetime | None = None) -> bool | None:
    if convo["kind"] != "offering" or not convo["sessionId"]:
        return None
    row: Any = await maybe_one(db, repo.DATE_CHAT_ROW, [convo["id"]])
    if not row:
        return None
    if row["chatMode"] == "one":
        return True
    starts = row["startsAt"] if isinstance(row["startsAt"], datetime) else datetime.fromisoformat(row["startsAt"])
    at = starts if starts.tzinfo else starts.replace(tzinfo=UTC)
    civil = at.astimezone(zone_info(row["timezone"])).date()
    moment = now if now is not None else clock.business_now()
    return weeks_archived(civil, row["archiveWeeks"], _today_in(row["timezone"], moment))
