from __future__ import annotations

import re
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, Literal

from app.core import clock
from app.core import text as core_text
from app.core.db import Db, maybe_one
from app.core.ratelimit import enforce_rate_limit
from app.domains.accounts.service.names import reader_names
from app.domains.accounts.service.players import player_ratings
from app.domains.accounts.service.visibility import readable_lines_many
from app.domains.connections.service.connections import connection_states
from app.domains.find.repo import people_search as repo
from app.domains.find.repo import players as players_repo
from app.domains.find.service.cities import city_key, distances_from
from app.domains.find.service.player_visibility import email_of, phone_of, player_target, role_of
from app.domains.find.types import LevelBasis, PeoplePage
from app.domains.students.service.groups import rating_text
from app.domains.students.service.picker_display import picker_rating_numbers
from app.shared.wording import PLAYERS_COPY

if TYPE_CHECKING:
    from app.core.paging import PageRequest
    from app.domains.accounts.types import Actor
    from app.domains.connections.types import ConnectionState
    from app.domains.find.types import KidRow, PersonSearchRow, PlayerSearchOptions, SearchedPerson

Purpose = Literal["find", "new_message", "lesson_pick"]

_ESCAPE_LIKE = re.compile(r"[%_\\]")


async def _search_extras(
    db: Db, actor: Actor, rows: list[PersonSearchRow], with_kids: bool
) -> tuple[list[KidRow], set[str], dict[str, ConnectionState], dict[str, bool], dict[str, str]]:
    kids: list[KidRow] = []
    if bool(actor["providerId"]) and with_kids and rows:
        kids = await db.query(players_repo.KIDS_SQL, [[r["userId"] for r in rows], actor["providerId"], clock.business_now()])
    student_ids: set[str] = set()
    if actor["providerId"] and rows:
        student_rows = await db.query(players_repo.STUDENT_IDS_SQL, [actor["providerId"], [r["userId"] for r in rows]])
        student_ids = {r["id"] for r in student_rows}
    states = await connection_states(db, actor["userId"], [r["userId"] for r in rows])
    names = await reader_names(db, actor["userId"], [r["userId"] for r in rows])
    courts: dict[str, str] = {}
    provider_ids = list(dict.fromkeys(r["providerId"] for r in rows if r["providerId"]))
    if provider_ids:
        for row in await db.query(repo.FIRST_COURTS_SQL, [provider_ids]):
            courts[row["providerId"]] = row["name"]
    return kids, student_ids, states, {user_id: shown["showUsername"] for user_id, shown in names.items()}, courts


def _search_results(
    rows: list[PersonSearchRow],
    kids: list[KidRow],
    student_ids: set[str],
    states: dict[str, ConnectionState],
    twins: dict[str, bool],
    courts: dict[str, str],
) -> list[SearchedPerson]:
    results: list[SearchedPerson] = []
    for r in rows:
        role = role_of(r)
        numbers = picker_rating_numbers({"ntrp": r["ntrp"], "utrSingles": r["utrSingles"]})
        results.append(
            {
                "target": player_target(r),
                "userId": r["userId"],
                "playerId": r["playerId"],
                "providerId": r["providerId"],
                "slug": r["slug"],
                "name": r["name"],
                "username": r["username"],
                "photoUrl": r["photoUrl"],
                "role": role,
                "roleLabel": PLAYERS_COPY["roles"][role],
                "city": r["city"],
                "area": courts.get(r["providerId"]) if r["providerId"] else None,
                "ntrp": numbers["ntrp"],
                "utr": numbers["utr"],
                "pickerRole": "Player" if r["userId"] in student_ids else None,
                "ratingText": rating_text(r),
                "connection": states.get(r["userId"]),
                "isStudent": r["userId"] in student_ids,
                "kids": [{"playerId": k["playerId"], "name": k["name"], "age": k["age"]} for k in kids if k["guardian"] == r["userId"]],
                "showUsername": twins.get(r["userId"], False),
            }
        )
    return results


async def _apply_line_switches(db: Db, actor: Actor, results: list[SearchedPerson], options: Mapping[str, Any] | None) -> list[SearchedPerson]:
    seen = await readable_lines_many(db, actor["userId"], [person["userId"] for person in results])
    gated: list[SearchedPerson] = []
    for person in results:
        lines = seen[person["userId"]]
        if not lines["city"]:
            person["city"] = None
            person["area"] = None
            if options is not None and (options.get("area") or options.get("nearMiles") is not None):
                continue
        if person["area"] is not None and not lines.get("homeCourts", True):
            person["area"] = person["city"]
        if not lines["rating"]:
            person["ntrp"] = None
            person["utr"] = None
            person["ratingText"] = None
            if options is not None and options.get("level") is not None:
                continue
        gated.append(person)
    return gated


async def _level_basis(db: Db, actor: Actor, options: Mapping[str, Any], purpose: str) -> tuple[str | None, float | None, LevelBasis | None]:
    if purpose != "find" or options.get("level") != "mine":
        return None, None, None
    if options.get("levelScale") is not None and options.get("levelValue") is not None:
        column = "ntrp" if options["levelScale"] == "ntrp" else "utr_singles"
        return column, options["levelValue"], {"scale": options["levelScale"], "value": options["levelValue"]}
    if not actor.get("playerId"):
        return None, None, None
    row = await maybe_one(db, repo.SELF_LEVEL_SQL, [actor["playerId"]])
    if not row:
        return None, None, None
    ratings = player_ratings({"utrSingles": row["utrSingles"], "utrDoubles": row["utrDoubles"], "ntrp": row["ntrp"], "wtn": row["wtn"]})
    if not ratings:
        if row["tier"] == "beginner":
            return "ntrp", 1.5, {"scale": "ntrp", "value": 1.5}
        return None, None, None
    first = ratings[0]
    label: Literal["ntrp", "utr", "wtn"] = "ntrp" if first["system"] == "ntrp" else "wtn" if first["system"] == "wtn" else "utr"
    return first["system"], first["value"], {"scale": label, "value": first["value"]}


async def search_for_people(
    db: Db,
    actor: Actor,
    query: str,
    purpose: Purpose,
    page: PageRequest | None,
    options: PlayerSearchOptions | Mapping[str, Any] | None = None,
) -> PeoplePage:
    await enforce_rate_limit(db, f"people.search.{purpose}:{actor['userId']}", 30, 60)
    options = options or {}
    query_text = core_text.trim(query)
    phone = phone_of(query_text)
    email = email_of(query_text)
    handle = query_text[1:] if query_text.startswith("@") else None
    if phone is None and core_text.length(query_text) == 1:
        found: PeoplePage = {"results": [], "nextCursor": None, "phone": None, "levelBasis": None}
        if options.get("nearMiles") is not None:
            found["nearApplied"] = False
            found["nearCity"] = None
        return found
    coach = bool(actor["providerId"])
    own_city = None
    here = None
    near_keys: list = []
    near_miles: list = []
    if purpose == "find":
        own_city_row = await maybe_one(db, players_repo.OWN_CITY_SQL, [actor["userId"]])
        own_city = (own_city_row or {}).get("city")
        here = city_key(own_city)
        near = distances_from(here)
        near_keys, near_miles = near["keys"], near["miles"]
    near_applied = purpose == "find" and options.get("nearMiles") is not None and len(near_keys) > 0
    area = city_key(options.get("area")) if purpose == "find" and options.get("area") else None
    like_source = handle if handle is not None else query_text
    like_pattern = _ESCAPE_LIKE.sub(lambda m: f"\\{m.group(0)}", like_source)
    column, value, basis = await _level_basis(db, actor, options, purpose)
    rows = await db.query(
        repo.search_sql(purpose),
        [
            actor["userId"],
            phone,
            like_pattern,
            coach,
            here,
            near_keys,
            near_miles,
            handle is not None,
            options.get("role") if purpose == "find" else None,
            options.get("level") if purpose == "find" else None,
            area,
            options.get("nearMiles") if near_applied else None,
            options.get("limit") if options.get("limit") is not None else 20,
            options.get("adultOnly") is True,
            email,
            column,
            value,
        ],
    )
    with_kids = purpose == "lesson_pick" or (purpose == "find" and options.get("adultOnly") is not True)
    kids, student_ids, states, twins, courts = await _search_extras(db, actor, rows, with_kids)
    results = await _apply_line_switches(db, actor, _search_results(rows, kids, student_ids, states, twins, courts), options if purpose == "find" else None)
    part, cursor = page.cut(results, lambda person: person["userId"]) if page else (results, None)
    found = PeoplePage(results=part, nextCursor=cursor, phone=phone, levelBasis=basis)
    if purpose == "find" and options.get("nearMiles") is not None:
        found["nearApplied"] = near_applied
        found["nearCity"] = core_text.trim(own_city) if near_applied and own_city and core_text.trim(own_city) else None
    return found
