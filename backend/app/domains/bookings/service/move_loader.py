from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

from app.core import clock
from app.core.db import Db
from app.domains.bookings.repo import move_requests as repo
from app.domains.bookings.repo.status import OPEN_STATUSES


@dataclass
class CardLoader:
    changes: dict[str, dict[str, Any]] = field(default_factory=dict)
    dates: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    answers: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    sessions: dict[str, dict[str, Any]] = field(default_factory=dict)
    bookings: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    spots: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    claims: dict[str, dict[str, Any]] = field(default_factory=dict)
    rules: dict[str, dict[str, Any]] = field(default_factory=dict)
    charges: dict[str, dict[str, Any] | None] = field(default_factory=dict)
    spans: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    names: dict[str, str] = field(default_factory=dict)
    still: dict[str, set[str]] = field(default_factory=dict)


def _group(rows: list[dict[str, Any]], key: str) -> dict[str, list[dict[str, Any]]]:
    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        grouped.setdefault(row[key], []).append(row)
    return grouped


async def still_booked(t: Db, changes: Iterable[Any]) -> dict[str, set[str]]:
    ids = [c["id"] for c in changes if c["state"] == "applied" and c["appliedBy"] == "move_now"]
    found: dict[str, set[str]] = {change_id: set() for change_id in ids}
    if ids:
        for row in await t.query(repo.STILL_BOOKED, [ids, clock.business_now(), list(OPEN_STATUSES)]):
            found[row["changeId"]].add(row["playerId"])
    return found


async def load_cards(t: Db, change_ids: list[str]) -> CardLoader:
    ids = list(dict.fromkeys(change_ids))
    changes = {c["id"]: c for c in await t.query(repo.CHANGES_BY_IDS, [ids])}
    dates = _group(await t.query(repo.DATES_OF_MANY, [ids]), "changeId")
    answers = _group(await t.query(repo.ANSWERS_OF_MANY, [ids]), "changeId")
    session_ids = list({d["sessionId"] for rows in dates.values() for d in rows if d["sessionId"]})
    sessions = {s["id"]: s for s in await t.query(repo.SESSIONS_BY_IDS, [session_ids])}
    bookings = _group(await t.query(repo.BOOKINGS_BY_SESSIONS, [session_ids]), "sessionId")
    rows = [b for group in bookings.values() for b in group]
    booking_ids = [b["id"] for b in rows]
    order_ids = list({b["orderId"] for b in rows if b["orderId"]})
    user_ids = list(
        {b["bookedByUserId"] for b in rows}
        | {c["askedByUserId"] for c in changes.values()}
        | {c["endedByUserId"] for c in changes.values() if c["endedByUserId"]}
    )
    spots = _group(await t.query(repo.ORDER_SPOTS_MANY, [order_ids]), "orderId")
    claims = {r["id"]: r for r in await t.query(repo.CLAIMS_FOR_BOOKINGS, [booking_ids])}
    rules = {
        r["id"]: {"cancelWindowHours": r["cancelWindowHours"], "lateCancelFeePct": r["lateCancelFeePct"], "noShowFeePct": r["noShowFeePct"]}
        for r in await t.query(repo.BOOKING_RULES_MANY, [booking_ids])
    }
    charges: dict[str, dict[str, Any] | None] = dict.fromkeys(booking_ids)
    for row in await t.query(repo.SCHEDULED_CHARGE_MANY, [booking_ids]):
        charges.setdefault(row["booking_id"], row)
    starts = [d["newStartsAt"] for rows in dates.values() for d in rows if d["newStartsAt"]]
    ends = [d["newEndsAt"] for rows in dates.values() for d in rows if d["newEndsAt"]]
    spans: dict[str, list[dict[str, Any]]] = {}
    if starts and ends:
        lo = min(starts, key=clock.ms)
        hi = max(ends, key=clock.ms)
        spans = _group(await t.query(repo.SPANS_FOR_USERS, [user_ids, list(OPEN_STATUSES), lo, hi]), "userId")
    names = {r["id"]: r["name"] for r in await t.query(repo.USERS_BY_IDS, [user_ids])}
    return CardLoader(
        changes=changes,
        dates=dates,
        answers=answers,
        sessions=sessions,
        bookings=bookings,
        spots=spots,
        claims=claims,
        rules=rules,
        charges=charges,
        spans=spans,
        names=names,
        still=await still_booked(t, changes.values()),
    )


def latest_booking(rows: list[dict[str, Any]], player_id: str) -> dict[str, Any] | None:
    mine = [r for r in rows if r["playerId"] == player_id]
    if not mine:
        return None
    return max(mine, key=lambda r: (str(r["created_at"]), r["id"]))
