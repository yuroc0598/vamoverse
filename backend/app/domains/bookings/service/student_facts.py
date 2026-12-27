from __future__ import annotations

from typing import TYPE_CHECKING, Literal
from zoneinfo import ZoneInfo

from app.core import clock
from app.core.db import Db, maybe_one
from app.domains.bookings.repo import student_facts as repo
from app.domains.payments.service.order_status import _pending_members
from app.domains.payments.types import PendingMember
from app.domains.students.repo import students as students_repo

if TYPE_CHECKING:
    from app.domains.bookings.types import StudentFactPayment, StudentFacts

KIND_OF_SESSION: dict[str, Literal["private", "group", "hitting"]] = {
    "private": "private",
    "semi_private": "group",
    "group": "group",
    "hitting": "hitting",
}

OPEN_MEMBER_STATES = ("due", "failed", "sent")


def _member_day(member: PendingMember) -> str:
    zone = member["timezone"] or member["providerZone"]
    return member["at"].astimezone(ZoneInfo(zone)).date().isoformat()


async def _payment_legs(db: Db, provider_id: str, player_ids: list[str]) -> dict[str, list[StudentFactPayment]]:
    out: dict[str, list[StudentFactPayment]] = {pid: [] for pid in player_ids}
    viewer = await maybe_one(db, repo.PROVIDER_USER, [provider_id])
    if viewer is None:
        return out
    members = await _pending_members(db, {"userId": viewer["userId"], "providerId": provider_id}, None, True)
    wanted = [m for m in members if m["kind"] in ("booking", "registration") and m["role"] == "receive" and m["state"] in OPEN_MEMBER_STATES]
    booking_ids = [m["id"] for m in wanted if m["kind"] == "booking"]
    reg_ids = [m["id"] for m in wanted if m["kind"] == "registration"]
    payers: dict[str, dict] = {}
    if booking_ids:
        payers.update({r["id"]: r for r in await db.query(repo.BOOKING_PAYERS, [booking_ids])})
    if reg_ids:
        payers.update({r["id"]: r for r in await db.query(repo.REG_PAYERS, [reg_ids])})
    bills: dict[str, list[str]] = {}
    for m in wanted:
        bills.setdefault(m["orderId"] or f"solo:{m['id']}", []).append(m["player"])
    for m in wanted:
        info = payers.get(m["id"]) or {}
        pid = info.get("playerId")
        if pid not in out:
            continue
        sent = m["sentCents"] or 0
        back = info.get("backCents") or 0
        denied = info.get("deniedAt") is not None
        kind: Literal["booking", "registration"] = "booking" if m["kind"] == "booking" else "registration"
        out[pid].append(
            {
                "bookingId": m["id"] if kind == "booking" else None,
                "registrationId": m["id"] if kind == "registration" else None,
                "kind": kind,
                "day": _member_day(m),
                "amountCents": m["baseCents"] if denied else max(0, m["baseCents"] - max(0, sent - back)),
                "childNames": list(dict.fromkeys(bills[m["orderId"] or f"solo:{m['id']}"])),
                "reportedBy": None if denied or sent <= 0 else m["person"],
                "sentCents": m["sentCents"],
                "sentMethod": m["sentMethod"],
            }
        )
    return out


async def student_facts(db: Db, provider_id: str, player_ids: list[str]) -> dict[str, StudentFacts]:
    now = clock.business_now()
    owners = {r["id"]: r["userId"] or r["guardianUserId"] for r in await db.query(repo.PLAYER_OWNERS, [player_ids])} if player_ids else {}
    out: dict[str, StudentFacts] = {pid: {"sessions": [], "packs": [], "payments": []} for pid in player_ids}
    legs = await _payment_legs(db, provider_id, player_ids)
    for pid in player_ids:
        out[pid]["payments"] = legs[pid]
        rows = await db.query(repo.STUDENT_SESSIONS, [provider_id, pid, now])
        out[pid]["sessions"] = [
            {
                "sessionId": r["sessionId"],
                "bookingId": r["bookingId"],
                "kind": KIND_OF_SESSION.get(r["kind"], "group"),
                "title": r["title"],
                "startsAt": r["startsAt"],
                "endsAt": r["endsAt"],
                "timezone": r["timezone"],
                "status": r["status"],
            }
            for r in rows
        ]
        owner = owners.get(pid)
        if owner:
            packs = await db.query(students_repo.STUDENT_PREPAID_SQL, [owner, provider_id, now])
            out[pid]["packs"] = [
                {
                    "id": p["id"],
                    "kinds": p["kinds"],
                    "durationMinutes": p["durationMinutes"],
                    "total": p["total"],
                    "used": p["used"],
                    "expiresAt": p["expiresAt"],
                }
                for p in packs
            ]
    return out
