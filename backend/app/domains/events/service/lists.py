from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal

from app.core import clock
from app.core.db import Db
from app.domains.events.repo import lists as repo
from app.domains.events.repo import views as views_repo
from app.domains.events.service import events as events_svc
from app.domains.events.service import views as views_svc
from app.shared.names import first_name

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.types import EventCard, EventDaySlot, EventSearch, HostingResult, MyEventStates


def parse_instant(value: str) -> datetime:
    return clock.to_ms(datetime.fromisoformat(value[:-1] + "+00:00" if value.endswith("Z") else value))


async def cards(db: Db, ids: list[str], now: datetime | None = None) -> list[EventCard]:
    rows = await events_svc.event_rows_by_id(db, ids)
    return await views_svc.to_event_cards(db, [rows[event_id] for event_id in ids if event_id in rows], now)


async def hosting_events(
    db: Db, actor: Actor, scope: Literal["upcoming", "past", "drafts"], kind: Literal["match", "camp"] | None = None, at: datetime | None = None
) -> HostingResult:
    if at is None:
        rows = await db.query(repo.hosting_rows_sql(scope=scope, with_at=False), [actor["userId"], kind])
    else:
        rows = await db.query(repo.hosting_rows_sql(scope=scope, with_at=True), [actor["userId"], kind, at])
    invites = await db.query(repo.HOSTING_INVITES_SQL, [actor["userId"], kind])
    rows_by_id = await events_svc.event_rows_by_id(db, [r["id"] for r in rows])
    present = [r for r in rows if r["id"] in rows_by_id]
    cards_ = await views_svc.to_event_cards_with_options(db, [rows_by_id[r["id"]] for r in present], at)
    out = []
    for i, (c, options) in enumerate(cards_):
        full = [o["label"] for o in options if o["full"]]
        seats_open = sum(o["seatsLeft"] for o in options if not o["full"])
        if c["status"] != "published":
            spots_text = None
        else:
            parts = [f"{', '.join(full)} full" if full else None, f"{seats_open} {'spot' if seats_open == 1 else 'spots'} left" if seats_open > 0 else None]
            spots_text = " · ".join(p for p in parts if p) or None
        out.append(
            {
                **c,
                "role": present[i]["role"],
                "roleLabel": "You organize" if present[i]["role"] == "creator" else "Co-host",
                "spotsText": spots_text,
            }
        )
    return {"events": out, "invites": await _invite_cards(db, invites)}


async def _invite_cards(db: Db, invites: list[dict[str, Any]]) -> list[EventCard]:
    cards_ = await cards(db, [r["id"] for r in invites])
    by_id = {r["id"]: r for r in invites}
    return [
        {
            **c,
            "invitedBy": by_id[c["id"]]["invitedBy"],
            "invitedAt": by_id[c["id"]]["invitedAt"],
            "powersText": views_svc.cohost_powers_text(c["kind"], first_name(by_id[c["id"]]["invitedBy"] or "")),
        }
        for c in cards_
    ]


async def event_schedule(db: Db, actor: Actor, from_: datetime, to: datetime) -> list[EventDaySlot]:
    rows = await db.query(repo.EVENT_SCHEDULE_SQL, [actor["userId"], from_, to])
    return sorted(rows, key=lambda r: r["startsAt"])


async def find_events(db: Db, search: EventSearch) -> list[EventCard]:
    kind, area, query = search.kind, search.area or None, search.query or None
    priced = search.price_range is not None
    rows = await db.query(
        views_repo.find_listed_sql(priced=priced),
        [
            kind,
            area,
            query,
            search.date_from,
            search.date_to,
            search.time_from_minutes,
            search.time_to_minutes,
            120 if priced else 30,
            search.instant,
        ],
    )
    if not priced:
        return await cards(db, [r["id"] for r in rows], search.at)
    prices = await views_svc.event_from_prices(db, rows, search.at)
    min_cents = search.price_range.get("min") if search.price_range else None
    max_cents = search.price_range.get("max") if search.price_range else None
    matching = [r for r in rows if (min_cents is None or prices[r["id"]] >= min_cents) and (max_cents is None or prices[r["id"]] <= max_cents)]
    return await cards(db, [r["id"] for r in matching[:30]], search.at)


async def my_event_states(db: Db, user_id: str, event_ids: list[str]) -> MyEventStates:
    states: MyEventStates = {}
    if not event_ids:
        return states
    regs = await db.query(repo.MY_EVENT_REGS_SQL, [event_ids, user_id])
    for r in regs:
        states[r["eventId"]] = "signedUp" if r["signedUp"] else "waitlisted"
    invited = await db.query(repo.MY_EVENT_INVITED_SQL, [event_ids, user_id])
    for r in invited:
        if r["eventId"] not in states:
            states[r["eventId"]] = "invited"
    return states


async def event_cards(db: Db, provider_id: str) -> list[EventCard]:
    rows = await db.query(repo.EVENT_CARDS_SQL, [provider_id, clock.business_now()])
    return await cards(db, [r["id"] for r in rows])
