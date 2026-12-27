from __future__ import annotations

from typing import TYPE_CHECKING, Any, TypedDict

from app.core import text
from app.core.db import Db
from app.domains.accounts.service.names import reader_names
from app.domains.accounts.service.visibility import display_area, readable_lines_many
from app.domains.app_info.flags import report_v3_enabled
from app.domains.chat.repo import contacts as repo
from app.domains.chat.service.inbox import list_threads
from app.domains.chat.types import Contact, ContactList, ContactTarget, PublicContact, Thread, ThreadListOpts
from app.domains.find.service.people_search import search_for_people
from app.domains.find.types import SearchedPerson
from app.domains.students.service.picker_display import picker_rating_numbers
from app.domains.students.types import PickerRoleLabel
from app.shared.names import first_name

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
    showUsername: bool
    secondName: str | None
    secondLine: str | None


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
    seen = await readable_lines_many(db, actor["userId"], [row["userId"] for row in rows])
    out: list[Contact] = []
    for row in rows:
        coach: Contact = {
            "label": row["name"],
            "username": row["username"],
            "target": {"providerId": row["providerId"]},
            "area": display_area(seen.get(row["userId"]), row["area"]),
            "ntrp": None,
            "utr": None,
            "roleLabel": _ROLE_LABELS[_provider_role(row)],
            "junior": False,
        }
        out.append(coach)
    return out


async def _families_of(db: Db, provider_id: str, reader_id: str) -> list[Family]:
    rows = await db.query(repo.FAMILIES_OF, [provider_id])
    seen = await readable_lines_many(db, reader_id, [row["userId"] for row in rows])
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
                "area": display_area(seen.get(row["userId"]), row["area"]),
                **(picker_rating_numbers({"ntrp": first["ntrp"], "utrSingles": first["utrSingles"]}) if first else {"ntrp": None, "utr": None}),
                "roleLabel": "Student" if row["hasJunior"] else "Player",
                "junior": first["junior"] if first else True,
            }
        )
    return out


async def _others_of(db: Db, actor: Actor) -> list[Contact]:
    rows = await db.query(repo.OTHERS_OF, [actor["userId"]])
    seen = await readable_lines_many(db, actor["userId"], [row["userId"] for row in rows])
    out: list[Contact] = []
    for row in rows:
        rating = picker_rating_numbers({"ntrp": row["selfNtrp"], "utrSingles": row["selfUtrSingles"]})
        other: Contact = {
            "label": row["name"],
            "username": row["username"],
            "target": {"userId": row["userId"]},
            "area": display_area(seen.get(row["userId"]), row["area"]),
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
    students = [_public(family) for family in await _families_of(db, actor["providerId"], actor["userId"])]
    return {"coaches": coaches, "students": students, "others": others}


_ROLE_LABELS: dict[str, PickerRoleLabel] = {"coach": "Coach", "player": "Player", "both": "Coach", "hitter": "Paid hitter"}


def _provider_role(row: dict[str, Any]) -> str:
    if row.get("offersCoaching") and row.get("offersHitting"):
        return "both"
    if row.get("offersHitting"):
        return "hitter"
    return "coach"


def _second_line(kids: list[str], area: str | None) -> str | None:
    if not kids:
        return None
    names = kids[0] if len(kids) == 1 else (" and ".join(kids) if len(kids) == 2 else f"{', '.join(kids[:-1])} and {kids[-1]}")
    return f"{names} · {area}" if area else names


def _found(person: SearchedPerson, twins: dict[str, Any], second: str | None) -> Found:
    target: ContactTarget = {"userId": person["userId"]}
    twin = twins.get(person["userId"]) or {}
    show = bool(twin.get("showUsername")) and bool(person["username"])
    return {
        "name": person["name"],
        "username": person["username"] or "",
        "playerId": person["playerId"],
        "target": target,
        "area": person["area"] or person["city"],
        "ntrp": person["ntrp"],
        "utr": person["utr"],
        "roleLabel": _ROLE_LABELS.get(person["role"]),
        "showUsername": show,
        "secondName": f"@{person['username']}" if show else None,
        "secondLine": second,
    }


async def search_chat(db: Db, actor: Actor, q: str) -> ChatSearch:
    needle = text.trim(q).removeprefix("@").lower()

    def matches(value: str) -> bool:
        return needle in value.lower()

    threads = [
        thread
        for thread in await list_threads(db, actor, None, ThreadListOpts(includeArchived=True))
        if matches(thread["title"]) or (thread["username"] is not None and matches(thread["username"]))
    ]
    found = await search_for_people(db, actor, q, "new_message", None)
    user_ids = [person["userId"] for person in found["results"]]
    twins = await reader_names(db, actor["userId"], user_ids)
    kids = await db.query(repo.FOUND_KIDS, [user_ids]) if user_ids else []
    coached = {r["id"] for r in await db.query(repo.COACHED_IDS, [actor["providerId"], [k["id"] for k in kids]])} if kids and actor["providerId"] else set()
    by_guardian: dict[str, list[str]] = {}
    for kid in kids:
        if kid["id"] in coached:
            by_guardian.setdefault(kid["guardian"], []).append(first_name(kid["name"]))
    people = [_found(person, twins, _second_line(by_guardian.get(person["userId"], []), person["area"] or person["city"])) for person in found["results"]]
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
