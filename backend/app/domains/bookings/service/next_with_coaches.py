from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db
from app.domains.bookings.repo import next_with_coaches as repo
from app.domains.bookings.service.todo_cards import KIND_OF
from app.domains.students.repo import students as students_repo
from app.domains.students.service.student_page import prepaid_label

if TYPE_CHECKING:
    from app.domains.bookings.types import CoachNext


async def next_with_coaches(db: Db, user_id: str, provider_ids: list[str]) -> list[CoachNext]:
    by_provider: dict[str, CoachNext] = {pid: {"providerId": pid, "nextSession": None, "prepaid": []} for pid in provider_ids}
    if not provider_ids:
        return []
    now = clock.business_now()
    for r in await db.query(repo.NEXT_WITH_COACHES, [user_id, provider_ids, now]):
        entry = by_provider.get(r["providerId"])
        if entry is None:
            continue
        entry["nextSession"] = {
            "ref": r["ref"],
            "id": r["refId"],
            "kind": "camp" if r["kind"] == "camp" else KIND_OF.get(r["kind"], "group"),
            "title": r["title"],
            "startsAt": r["startsAt"],
            "playerId": r["playerId"],
            "playerName": r["playerName"],
        }
    for pid in provider_ids:
        rows = await db.query(students_repo.STUDENT_PREPAID_SQL, [user_id, pid, now])
        by_provider[pid]["prepaid"] = [
            {
                "id": r["id"],
                "label": prepaid_label(r["kinds"], r["durationMinutes"]),
                "left": r["total"] - r["used"],
                "of": r["total"],
                "expiresAt": r["expiresAt"],
            }
            for r in rows
        ]
    return [by_provider[pid] for pid in provider_ids]
