from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.bookings.service.next_with_coaches import next_with_coaches
from app.domains.students.repo import students as repo
from app.domains.students.schemas import ClientChanges
from app.domains.students.service.client_list import list_clients
from app.domains.students.service.student_page import PREPAID_KIND_NAMES, WEEKDAY_PLURAL, get_student, prepaid_label, student_prepaid, time_span
from app.shared.names import first_name
from app.shared.wording import FIND_CARD_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.students.types import MyCoach

__all__ = [
    "PREPAID_KIND_NAMES",
    "WEEKDAY_PLURAL",
    "get_student",
    "is_client_of",
    "is_client_user",
    "leave_crew",
    "list_clients",
    "list_my_coaches",
    "prepaid_label",
    "remove_client",
    "student_prepaid",
    "time_span",
    "update_client",
]


async def update_client(db: Db, provider_id: str, player_id: str, changes: ClientChanges) -> None:
    rows = await db.query(repo.UPDATE_CLIENT_SQL, [provider_id, player_id, "note" in changes.given(), changes.note, changes.status])
    if not rows:
        raise fail.not_found("Student")


async def remove_client(db: Db, provider_id: str, player_id: str) -> None:
    await update_client(db, provider_id, player_id, ClientChanges.model_construct(status="archived", _fields_set={"status"}))


async def leave_crew(db: Db, actor: Actor, provider_id: str) -> None:
    await db.query(repo.LEAVE_CREW_SQL, [provider_id, actor["userId"]])


async def list_my_coaches(db: Db, actor: Actor) -> list[MyCoach]:
    rows = await db.query(repo.LIST_MY_COACHES_SQL, [actor["userId"]])
    coming = {entry["providerId"]: entry for entry in await next_with_coaches(db, actor["userId"], [row["providerId"] for row in rows])}
    player_ids = [entry["nextSession"]["playerId"] for entry in coming.values() if entry["nextSession"] and entry["nextSession"]["playerId"]]
    juniors = {row["id"] for row in await db.query(repo.JUNIOR_IDS_OF, [player_ids, actor["userId"]])} if player_ids else set()
    coaches = []
    for row in rows:
        entry = coming[row["providerId"]]
        lesson = entry["nextSession"]
        thread = await maybe_one(db, repo.DIRECT_THREAD_OF, [row["providerId"], actor["userId"]])
        coaches.append(
            {
                "providerId": row["providerId"],
                "slug": row["slug"],
                "name": row["name"],
                "photoUrl": row["photoUrl"],
                "headline": row["headline"],
                "offersCoaching": row["offersCoaching"],
                "offersHitting": row["offersHitting"],
                "roleLabel": FIND_CARD_COPY["both"]
                if row["offersCoaching"] and row["offersHitting"]
                else FIND_CARD_COPY["coach"]
                if row["offersCoaching"]
                else FIND_CARD_COPY["hitter"],
                "nextLesson": {
                    "id": lesson["id"],
                    "ref": lesson["ref"],
                    "kind": lesson["kind"],
                    "title": lesson["title"],
                    "startsAt": lesson["startsAt"],
                    "childName": first_name(lesson["playerName"]) if lesson["playerId"] in juniors else None,
                }
                if lesson
                else None,
                "prepaidLeft": sum(pack["left"] for pack in entry["prepaid"]),
                "packs": entry["prepaid"],
                "bookPath": f"/p/{row['slug']}/book",
                "messagePath": f"/messages/{thread['id']}" if thread else None,
            }
        )
    return coaches


async def is_client_of(db: Db, provider_id: str, player_id: str) -> bool:
    return bool(await maybe_one(db, repo.IS_CLIENT_OF_SQL, [provider_id, player_id]))


async def is_client_user(db: Db, provider_id: str, user_id: str) -> bool:
    return bool(await maybe_one(db, repo.IS_CLIENT_USER_SQL, [provider_id, user_id]))
