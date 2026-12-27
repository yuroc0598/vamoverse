from __future__ import annotations

import hashlib
from datetime import datetime
from typing import TYPE_CHECKING, Any, cast

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.repo.status import ASKED_STATUSES
from app.domains.bookings.service.move_loader import CardLoader, latest_booking
from app.domains.events.repo import day_move as day_repo
from app.domains.schedule.repo import sessions as sessions_repo
from app.domains.schedule.service.series_status import with_started

if TYPE_CHECKING:
    from app.domains.bookings.schemas import FamilyMoveAsk
    from app.domains.bookings.types import CoachMovePreview, MoveChangeRow, MoveDateRow
    from app.domains.schedule.schemas import CoachMoveAsk
    from app.domains.schedule.types import SessionView


def short_hash(parts: list[str]) -> str:
    return hashlib.sha256("\n".join(parts).encode()).hexdigest()[:12]


async def _day_event_ids(t: Db, dates: list[MoveDateRow]) -> dict[str, str]:
    out: dict[str, str] = {}
    for date in dates:
        if date["dayId"] is not None and date["dayId"] not in out:
            day = await maybe_one(t, day_repo.DAY_BY_ID, [date["dayId"]])
            if day is not None:
                out[date["dayId"]] = day["eventId"]
    return out


async def roster_players(t: Db, dates: list[MoveDateRow], loader: CardLoader | None = None) -> list[dict[str, Any]]:
    seen: dict[str, dict[str, Any]] = {}
    events = await _day_event_ids(t, dates)
    for date in dates:
        if date["sessionId"] is not None:
            if loader is not None:
                rows = sorted(
                    [r for r in loader.bookings.get(date["sessionId"], []) if r["status"] in ASKED_STATUSES],
                    key=lambda r: (r["created_at"], r["id"]),
                )
            else:
                rows = await t.query(repo.SESSION_ROSTER_OPEN, [date["sessionId"], list(ASKED_STATUSES)])
            for row in rows:
                seen.setdefault(row["playerId"], {**row, "sessionIds": [], "dayIds": []})
                if date["sessionId"] not in seen[row["playerId"]]["sessionIds"]:
                    seen[row["playerId"]]["sessionIds"].append(date["sessionId"])
        elif date["dayId"] is not None and date["dayId"] in events:
            for row in await t.query(day_repo.DAY_ROSTER, [events[date["dayId"]], date["dayId"]]):
                seen.setdefault(row["playerId"], {**row, "sessionIds": [], "dayIds": []})
                if date["dayId"] not in seen[row["playerId"]]["dayIds"]:
                    seen[row["playerId"]]["dayIds"].append(date["dayId"])
    return list(seen.values())


async def frozen_players(t: Db, change_id: str, dates: list[MoveDateRow], loader: CardLoader | None = None) -> list[dict[str, Any]]:
    seen: dict[str, dict[str, Any]] = {}
    answers = loader.answers.get(change_id, []) if loader is not None else await t.query(repo.ANSWERS_OF, [change_id])
    events = await _day_event_ids(t, dates)
    for answer in answers:
        for date in dates:
            if date["sessionId"] is not None:
                if loader is not None:
                    latest = latest_booking(loader.bookings.get(date["sessionId"], []), answer["playerId"])
                else:
                    latest = await maybe_one(t, repo.BOOKING_ON_SESSION, [date["sessionId"], answer["playerId"]])
                key, target = "sessionIds", date["sessionId"]
            elif date["dayId"] is not None and date["dayId"] in events:
                latest = await maybe_one(t, day_repo.REG_ON_DAY, [events[date["dayId"]], date["dayId"], answer["playerId"]])
                key, target = "dayIds", date["dayId"]
            else:
                continue
            if latest is None:
                continue
            seen.setdefault(answer["playerId"], {**latest, "sessionIds": [], "dayIds": []})
            if target not in seen[answer["playerId"]][key]:
                seen[answer["playerId"]][key].append(target)
    return list(seen.values())


async def _session_of(t: Db, session_id: str, loader: CardLoader | None = None) -> SessionView:
    if loader is not None:
        row = loader.sessions.get(session_id)
        assert row is not None
        return with_started(cast("SessionView", row))
    row = await maybe_one(t, f"{sessions_repo.SESSION_SELECT} WHERE s.id = $1", [session_id])
    assert row is not None
    return with_started(row)


async def hashes_for(t: Db, dates: list[MoveDateRow], players: list[dict[str, Any]], loader: CardLoader | None = None) -> tuple[str, str]:
    roster = sorted(f"{p['playerId']}:{p['id']}:{p['status']}" for p in players)
    prices = sorted(f"{p['id']}:{p['priceCents']}:{p['paymentStatus']}:{p.get('feeShareCents')}" for p in players)
    for date in dates:
        if date["sessionId"] is not None:
            session = await _session_of(t, date["sessionId"], loader)
            prices.append(f"{session['id']}:{session['priceCents']}:{clock.ms(session['startsAt'])}")
        elif date["dayId"] is not None:
            day = await maybe_one(t, day_repo.DAY_BY_ID, [date["dayId"]])
            if day is not None:
                prices.append(f"{day['id']}:{clock.ms(day['startsAt'])}")
    return short_hash(roster), short_hash(prices)


def _answer_by(preview: CoachMovePreview) -> datetime:
    olds = [entry["old"]["startsAt"] for entry in preview["dates"]]
    news = [entry["new"]["startsAt"] for entry in preview["dates"]]
    return min([*olds, *news], key=clock.ms)


async def _insert_change(
    t: Db,
    provider_id: str,
    user_id: str,
    preview: CoachMovePreview,
    body: CoachMoveAsk | FamilyMoveAsk,
    change_id: str,
    hashes: tuple[str, str],
    asked_by: str,
) -> None:
    await t.query(
        repo.INSERT_CHANGE,
        [
            change_id,
            preview["kind"],
            asked_by,
            user_id,
            provider_id,
            body.reason_key,
            body.note,
            body.if_declined,
            _answer_by(preview),
            None,
            hashes[0],
            hashes[1],
            body.supersedes,
        ],
    )


async def _insert_dates(t: Db, change_id: str, dates: list[MoveDateRow], asked: list[dict[str, Any]]) -> None:
    for date in dates:
        await t.query(
            repo.INSERT_DATE,
            [
                date["id"],
                change_id,
                date["sessionId"],
                date["dayId"],
                date["changes"],
                date["oldStartsAt"],
                date["oldEndsAt"],
                date["newStartsAt"],
                date["newEndsAt"],
                date["oldCourtId"],
                date["newCourtId"],
                date["oldPlace"],
                date["newPlace"],
            ],
        )
    for row in asked:
        await t.query(repo.UPSERT_ANSWER, [change_id, row["playerId"], row["bookedByUserId"]])


async def _supersede_open(t: Db, provider_id: str, supersedes: str) -> None:
    old = await maybe_one(t, repo.GET_CHANGE, [supersedes])
    if old is None or old["providerId"] != provider_id or old["state"] != "open":
        raise fail.conflict("That request already ended.", {"reason": "request_ended"})
    await t.query(repo.LOCK_CHANGE, [supersedes])


async def newest_open_for_session(db: Db, session_id: str) -> MoveChangeRow | None:
    return await maybe_one(db, repo.NEWEST_OPEN_FOR_SESSION, [session_id])
