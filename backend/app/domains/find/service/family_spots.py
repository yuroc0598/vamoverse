from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, NamedTuple

from app.core.db import Db, Row
from app.domains.find.repo import find as repo
from app.domains.find.service.cards import hold_text, invited_entry

if TYPE_CHECKING:
    from app.domains.find.types import EnrolledPlayer, InvitedPlayer, OfferedPlayer


class FamilySpots(NamedTuple):
    booked: set[str]
    enrolled: dict[str, list[EnrolledPlayer]]
    offered: dict[str, list[OfferedPlayer]]
    invited: dict[str, list[InvitedPlayer]]
    waitlist: dict[str, int]


def _held(row: Row, booking_id: str | None, registration_id: str | None, until: datetime) -> OfferedPlayer:
    return {"playerId": row["playerId"], "name": row["name"], "bookingId": booking_id, "registrationId": registration_id, "heldUntil": until}


def _invited_to_event(row: Row) -> InvitedPlayer:
    return {
        "playerId": row["playerId"],
        "name": row["name"],
        "bookingId": None,
        "registrationId": row["registrationId"],
        "inviteLink": f"/r/{row['registrationId']}",
        "holdUntil": row["heldUntil"],
        "holdText": hold_text(row["heldUntil"], row["timezone"]),
    }


async def family_spots(db: Db, family: list[str], session_ids: list[str], waiting: str | None) -> FamilySpots:
    spots = FamilySpots(set(), {}, {}, {}, {})
    if not family or not session_ids:
        return spots
    spots.booked.update(r["id"] for r in await db.query(repo.BOOKED_SESSIONS_SQL, [session_ids, family]))
    for r in await db.query(repo.ENROLLED_SESSIONS_SQL, [session_ids, family]):
        spots.enrolled.setdefault(r["id"], []).append({"playerId": r["playerId"], "name": r["name"]})
    for r in await db.query(repo.HELD_SPOTS_SQL, [session_ids, family]):
        if r["status"] == "offered":
            spots.offered.setdefault(r["id"], []).append(_held(r, r["bookingId"], None, r["offerExpiresAt"]))
        else:
            entry = invited_entry(r["playerId"], r["name"], r["bookingId"], r["offerExpiresAt"], r["startsAt"], r["timezone"])
            spots.invited.setdefault(r["id"], []).append(entry)
    if waiting:
        spots.waitlist.update({r["id"]: r["pos"] for r in await db.query(repo.WAITLIST_POSITIONS_SQL, [session_ids, waiting])})
    return spots


async def add_event_spots(db: Db, spots: FamilySpots, family: list[str], event_ids: list[str]) -> None:
    if not family or not event_ids:
        return
    spots.booked.update(r["id"] for r in await db.query(repo.BOOKED_EVENTS_SQL, [event_ids, family]))
    for r in await db.query(repo.ENROLLED_EVENTS_SQL, [event_ids, family]):
        spots.enrolled.setdefault(r["id"], []).append({"playerId": r["playerId"], "name": r["name"]})
    for r in await db.query(repo.HELD_EVENT_SPOTS_SQL, [event_ids, family]):
        if r["opened"]:
            spots.offered.setdefault(r["id"], []).append(_held(r, None, r["registrationId"], r["heldUntil"]))
        else:
            spots.invited.setdefault(r["id"], []).append(_invited_to_event(r))
