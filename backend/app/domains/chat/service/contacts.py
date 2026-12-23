from __future__ import annotations

from typing import TYPE_CHECKING, TypedDict

from app.core import text
from app.core.db import Db
from app.domains.app_info.flags import report_v3_enabled
from app.domains.chat.repo import contacts as repo
from app.domains.chat.service.inbox import list_threads
from app.domains.chat.types import Contact, ContactList, ContactTarget, PublicContact, Thread, ThreadListOpts
from app.domains.students.service.picker_display import picker_rating_numbers
from app.domains.students.types import PickerRoleLabel

if TYPE_CHECKING:
    from app.core.paging import PageRequest
    from app.domains.accounts.types import Actor


class Found(TypedDict):
    name: str
    username: str
    playerId: str | None
    target: ContactTarget
    area: str | None
    ntrp: float | None
    utr: float | None
    roleLabel: PickerRoleLabel | None


class ChatSearch(TypedDict):
    threads: list[Thread]
    people: list[Found]


class ChatSearchPage(TypedDict):
    threads: list[Thread]
    people: list[Found]
    nextCursor: str | None


async def search_page(db: Db, actor: Actor, q: str, page: PageRequest) -> ChatSearchPage:
    found = await search_chat(db, actor, q)
    seen_threads, seen_people = page.place or (None, None)
    threads, more_threads = page.part(found["threads"], lambda thread: thread["id"], seen_threads)
    people, more_people = page.part(found["people"], lambda person: person["username"], seen_people)
    more = page.next_cursor([more_threads, more_people]) if more_threads or more_people else None
    return {"threads": threads, "people": people, "nextCursor": more}


class Family(Contact):
    names: list[str]
    firstPlayerId: str


async def _coaches_of(db: Db, actor: Actor) -> list[Contact]:
    rows = await db.query(repo.COACHES_OF, [actor["userId"]])
    out: list[Contact] = []
    for row in rows:
        coach: Contact = {
            "label": row["name"],
            "username": row["username"],
            "target": {"providerId": row["providerId"]},
            "area": row["area"],
            "ntrp": None,
            "utr": None,
            "roleLabel": "Coach",
            "junior": False,
        }
        out.append(coach)
    return out


async def _families_of(db: Db, provider_id: str) -> list[Family]:
    rows = await db.query(repo.FAMILIES_OF, [provider_id])
    levels = await repo.family_levels(db, [row["ids"][0] for row in rows])
    by_id = {level["id"]: level for level in levels}
    out = []
    for row in rows:
        first = by_id.get(row["ids"][0])
        names = [row["contactName"], row["username"], *row["names"]]
        out.append(
            {
                "label": row["contactName"]
                if len(row["names"]) == 1 and row["names"][0] == row["contactName"]
                else f"{row['contactName']} · {', '.join(row['names'])}",
                "username": row["username"],
                "target": {"playerId": row["ids"][0]},
                "names": names,
                "firstPlayerId": row["ids"][0],
                "area": row["area"],
                **(picker_rating_numbers({"ntrp": first["ntrp"], "utrSingles": first["utrSingles"]}) if first else {"ntrp": None, "utr": None}),
                "roleLabel": "Student" if row["hasJunior"] else "Player",
                "junior": first["junior"] if first else True,
            }
        )
    return out


async def _others_of(db: Db, actor: Actor) -> list[Contact]:
    rows = await db.query(repo.OTHERS_OF, [actor["userId"]])
    out: list[Contact] = []
    for row in rows:
        rating = picker_rating_numbers({"ntrp": row["selfNtrp"], "utrSingles": row["selfUtrSingles"]})
        other: Contact = {
            "label": row["name"],
            "username": row["username"],
            "target": {"userId": row["userId"]},
            "area": row["area"],
            "ntrp": rating["ntrp"],
            "utr": rating["utr"],
            "roleLabel": row["roleLabel"],
            "junior": False,
        }
        out.append(other)
    return out


def _public(contact: Contact) -> PublicContact:
    return {
        "label": contact["label"],
        "username": contact["username"],
        "target": contact["target"],
        "area": contact["area"],
        "ntrp": contact["ntrp"],
        "utr": contact["utr"],
        "roleLabel": contact["roleLabel"],
        "junior": contact["junior"],
    }


async def list_contacts(db: Db, actor: Actor) -> ContactList:
    coaches = await _coaches_of(db, actor)
    others = await _others_of(db, actor)
    if not actor["providerId"]:
        return {"coaches": coaches, "students": [], "others": others}
    students = [_public(family) for family in await _families_of(db, actor["providerId"])]
    return {"coaches": coaches, "students": students, "others": others}


async def search_chat(db: Db, actor: Actor, q: str) -> ChatSearch:
    needle = text.trim(q).removeprefix("@").lower()

    def matches(value: str) -> bool:
        return needle in value.lower()

    threads = [
        thread
        for thread in await list_threads(db, actor, None, ThreadListOpts(includeArchived=True))
        if matches(thread["title"]) or (thread["username"] is not None and matches(thread["username"]))
    ]
    people: list[Found] = [
        {
            "name": coach["label"],
            "username": coach["username"],
            "playerId": None,
            "target": coach["target"],
            "area": coach["area"],
            "ntrp": coach["ntrp"],
            "utr": coach["utr"],
            "roleLabel": coach["roleLabel"],
        }
        for coach in await _coaches_of(db, actor)
        if matches(coach["label"]) or matches(coach["username"])
    ]
    if actor["providerId"]:
        for family in await _families_of(db, actor["providerId"]):
            if any(matches(name) for name in family["names"]):
                people.append(
                    {
                        "name": family["label"],
                        "username": family["username"],
                        "playerId": family["firstPlayerId"],
                        "target": family["target"],
                        "area": family["area"],
                        "ntrp": family["ntrp"],
                        "utr": family["utr"],
                        "roleLabel": family["roleLabel"],
                    }
                )
    if report_v3_enabled():
        return await _exclude_pair_blocked(db, actor["userId"], threads, people)
    return {"threads": threads, "people": people}


async def _exclude_pair_blocked(db: Db, viewer: str, threads: list[Thread], people: list[Found]) -> ChatSearch:
    ids = [thread["id"] for thread in threads if thread["kind"] in ("direct", "pair")]
    counter: dict[str, str] = {}
    if ids:
        rows = await db.query(repo.COUNTERPARTS, [ids])
        for row in rows:
            counter[row["id"]] = row["directUser"] or "" if row["providerUser"] == viewer else row["providerUser"] or ""
    provider_ids = list({found["target"]["providerId"] for found in people if "providerId" in found["target"]})
    provider_users = {row["id"]: row["user"] for row in await db.query(repo.PROVIDER_USERS, [provider_ids])} if provider_ids else {}
    player_ids = list({found["playerId"] for found in people if found["playerId"]})
    player_users = {row["id"]: row["user"] for row in await db.query(repo.PLAYER_USERS, [player_ids])} if player_ids else {}

    def person_user(found: Found) -> str:
        if "providerId" in found["target"]:
            return provider_users.get(found["target"]["providerId"], "")
        if "userId" in found["target"]:
            return found["target"]["userId"]
        if found["playerId"]:
            return player_users.get(found["playerId"], "")
        return ""

    candidates = [counter[id] for id in ids if counter.get(id)] + [person_user(found) for found in people]
    others = list(dict.fromkeys(user for user in candidates if user and user != viewer))
    blocked = {row["other"] for row in await db.query(repo.EITHER_BLOCKED_ANY, [viewer, others])} if others else set()
    kept = [found for found in people if not (user := person_user(found)) or user not in blocked]
    return {"threads": [thread for thread in threads if not counter.get(thread["id"]) or counter[thread["id"]] not in blocked], "people": kept}
