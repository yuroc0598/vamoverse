from typing import Literal

from app.core import clock, text
from app.core.bodies import Page
from app.core.db import Db, maybe_one
from app.core.paging import PageRequest
from app.domains.accounts.repo import visibility as visibility_repo
from app.domains.accounts.service.visibility import display_area, readable_lines_many
from app.domains.accounts.types import LevelPatch
from app.domains.bookings.service.owed import who_text
from app.domains.students.repo import students as repo
from app.domains.students.service.groups import rating_text
from app.domains.students.service.picker_display import picker_rating_numbers
from app.domains.students.types import Client, ClientGroup, ClientRow
from app.shared.format import presented_kind, upcoming_text

KIND_ORDER = ("private", "group", "camp", "hitting")


async def list_clients(
    db: Db, provider_id: str, *, search: str | None = None, include_archived: bool | None = None, player_id: str | None = None, booked: bool | None = None
) -> list[Client]:
    now = clock.business_now()
    rows = await db.query(
        repo.LIST_CLIENTS_SQL,
        [provider_id, bool(include_archived), text.trim(search or "") or None, [player_id] if player_id is not None else None, bool(booked), now],
    )
    return await _clients(db, provider_id, rows)


async def list_client_page(
    db: Db, provider_id: str, page: PageRequest, *, search: str | None = None, include_archived: bool | None = None, booked: bool | None = None
) -> Page[Client]:
    now = clock.business_now()
    args: list = [provider_id, bool(include_archived), text.trim(search or "") or None, None, bool(booked), now]
    id_rows = await db.query(repo.CLIENT_PAGE_IDS_SQL, args)
    items, cursor = page.cut([r["playerId"] for r in id_rows], lambda player_id: player_id)
    rows = await db.query(repo.LIST_CLIENTS_SQL, [*args[:3], items or None, *args[4:]]) if items else []
    return {"items": await _clients(db, provider_id, rows), "nextCursor": cursor}


async def _clients(db: Db, provider_id: str, rows: list[ClientRow]) -> list[Client]:
    ids = [r["playerId"] for r in rows]
    membership = await db.query(repo.CLIENT_MEMBERSHIP_SQL, [provider_id, ids, clock.business_now()]) if rows else []
    groups_of: dict[str, list[ClientGroup]] = {}
    for m in membership:
        groups_of.setdefault(m["playerId"], []).append({"offeringId": m["offeringId"], "title": m["title"], "kind": "group"})
    kind_rows = await db.query(repo.CLIENT_KINDS_SQL, [provider_id, ids]) if rows else []
    kinds_of: dict[str, list[Literal["private", "group", "hitting", "camp"]]] = {}
    for k in kind_rows:
        presented = "camp" if k["kind"] == "camp" else presented_kind(k["kind"])
        known = kinds_of.setdefault(k["playerId"], [])
        if presented not in known:
            known.append(presented)
    coach = await maybe_one(db, visibility_repo.PROVIDER_USER_OF, [provider_id])
    seen = await readable_lines_many(db, coach["user_id"] if coach else "", [r["contactUserId"] for r in rows]) if rows else {}
    out: list[Client] = []
    for r in rows:
        patch: LevelPatch = {
            "utrSingles": r["utrSingles"],
            "utrDoubles": r["utrDoubles"],
            "ntrp": r["ntrp"],
            "wtn": r["wtn"],
            "utrProfileId": r["utrProfileId"],
            "tier": r["tier"],
        }
        rated = rating_text(patch)
        numbers = picker_rating_numbers({"ntrp": r["ntrp"], "utrSingles": r["utrSingles"]})
        lessons = r["upcomingLessons"]
        camps = r["upcomingCamps"]
        tournaments = r["upcomingTournaments"]
        client: Client = {
            "playerId": r["playerId"],
            "playerName": r["playerName"],
            "junior": r["junior"],
            "age": r["age"],
            "contactUserId": r["contactUserId"],
            "contactName": r["contactName"],
            "contactUsername": r["contactUsername"],
            "ratingText": rated,
            "area": display_area(seen.get(r["contactUserId"]), r["area"]),
            "ntrp": numbers["ntrp"],
            "utr": numbers["utr"],
            "roleLabel": r["roleLabel"],
            "photoUrl": r["photoUrl"],
            "status": r["status"],
            "source": r["source"],
            "notes": r["notes"],
            "groups": groups_of.get(r["playerId"], []),
            "kinds": sorted(kinds_of.get(r["playerId"], []), key=KIND_ORDER.index),
            "upcoming": lessons + camps + tournaments,
            "upcomingText": upcoming_text({"lessons": lessons, "camps": camps, "tournaments": tournaments}),
            "whoText": who_text(r["playerName"], r["contactName"] if r["junior"] else None),
            "lastSessionAt": r["lastSessionAt"],
            "lastEndedAt": r["lastEndedAt"],
            "nextSessionAt": r["nextSessionAt"],
            "owedCents": r["owedCents"],
        }
        out.append(client)
    return out
