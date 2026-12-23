from __future__ import annotations

import re
from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from app.core import text as core_text
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ratelimit import enforce_rate_limit
from app.domains.connections.service.connections import connection_states
from app.domains.find.repo import players as repo
from app.domains.find.service.cities import city_key, distances_from
from app.domains.find.service.player_visibility import email_of, phone_digits_of, phone_of, player_target, role_of
from app.domains.find.types import PeoplePage
from app.domains.students.service.blocks import pair_block_state
from app.domains.students.service.groups import rating_text
from app.domains.students.service.picker_display import picker_rating_numbers
from app.shared.wording import PLAYERS_COPY

if TYPE_CHECKING:
    from app.core.paging import PageRequest
    from app.domains.accounts.types import Actor
    from app.domains.connections.types import ConnectionState
    from app.domains.find.types import KidRow, PersonSearchRow, PlayerProfile, PlayerSearchOptions, SearchedPerson

_ESCAPE_LIKE = re.compile(r"[%_\\]")


async def _search_extras(db: Db, actor: Actor, rows: list[PersonSearchRow], adult_only: bool) -> tuple[list[KidRow], set[str], dict[str, ConnectionState]]:
    kids: list[KidRow] = []
    if bool(actor["providerId"]) and not adult_only and rows:
        kids = await db.query(repo.KIDS_SQL, [[r["userId"] for r in rows], actor["providerId"]])
    student_ids: set[str] = set()
    if actor["providerId"] and rows:
        student_rows = await db.query(repo.STUDENT_IDS_SQL, [actor["providerId"], [r["userId"] for r in rows]])
        student_ids = {r["id"] for r in student_rows}
    states = await connection_states(db, actor["userId"], [r["userId"] for r in rows])
    return kids, student_ids, states


def _search_results(
    rows: list[PersonSearchRow],
    kids: list[KidRow],
    student_ids: set[str],
    states: dict[str, ConnectionState],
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
                "area": r["city"],
                "ntrp": numbers["ntrp"],
                "utr": numbers["utr"],
                "pickerRole": "Player" if r["userId"] in student_ids else None,
                "ratingText": rating_text(r),
                "connection": states.get(r["userId"]),
                "isStudent": r["userId"] in student_ids,
                "kids": [{"playerId": k["playerId"], "name": k["name"], "age": k["age"]} for k in kids if k["guardian"] == r["userId"]],
            }
        )
    return results


async def search_players(
    db: Db, actor: Actor, query: str, options: PlayerSearchOptions | Mapping[str, Any] | None, page: PageRequest | None = None
) -> PeoplePage:
    await enforce_rate_limit(db, f"players.search:{actor['userId']}", 30, 60)
    options = options or {}
    query_text = core_text.trim(query)
    phone = phone_of(query_text)
    phone_digits = phone_digits_of(query_text)
    email = email_of(query_text)
    handle = query_text[1:] if query_text.startswith("@") else None
    if phone is None and phone_digits is None and core_text.length(query_text) == 1:
        found: PeoplePage = {"results": [], "nextCursor": None, "phone": None}
        if options.get("nearMiles") is not None:
            found["nearApplied"] = False
            found["nearCity"] = None
        return found
    coach = bool(actor["providerId"])
    own_city_row = await maybe_one(db, repo.OWN_CITY_SQL, [actor["userId"]])
    own_city = (own_city_row or {}).get("city")
    here = city_key(own_city)
    near = distances_from(here)
    near_applied = options.get("nearMiles") is not None and len(near["keys"]) > 0
    area = city_key(options.get("area")) if options.get("area") else None
    like_source = handle if handle is not None else query_text
    like_pattern = _ESCAPE_LIKE.sub(lambda m: f"\\{m.group(0)}", like_source)
    rows = await db.query(
        repo.search_players_sql(),
        [
            actor["userId"],
            phone,
            like_pattern,
            coach,
            here,
            near["keys"],
            near["miles"],
            handle is not None,
            options.get("role"),
            options.get("level"),
            area,
            options.get("nearMiles") if near_applied else None,
            options.get("limit") if options.get("limit") is not None else 20,
            options.get("adultOnly") is True,
            phone_digits,
            actor["providerId"],
            email,
        ],
    )
    kids, student_ids, states = await _search_extras(db, actor, rows, options.get("adultOnly") is True)
    results = _search_results(rows, kids, student_ids, states)
    part, cursor = page.cut(results, lambda person: person["userId"]) if page else (results, None)
    found = PeoplePage(results=part, nextCursor=cursor, phone=phone)
    if options.get("nearMiles") is not None:
        found["nearApplied"] = near_applied
        found["nearCity"] = core_text.trim(own_city) if near_applied and own_city and core_text.trim(own_city) else None
    return found


async def player_profile(db: Db, actor: Actor, user_id: str) -> PlayerProfile:
    await enforce_rate_limit(db, f"players.profile:{actor['userId']}", 120, 60)
    row = None
    if user_id != actor["userId"]:
        row = await maybe_one(
            db,
            repo.PROFILE_SQL,
            [actor["userId"], user_id, bool(actor["providerId"])],
        )
    if row is None:
        raise fail.not_found("Person")
    connection = (await connection_states(db, actor["userId"], [row["userId"]])).get(row["userId"])
    role = role_of(row)
    return {
        "userId": row["userId"],
        "name": row["name"],
        "username": row["username"],
        "photoUrl": row["photoUrl"],
        "role": role,
        "roleLabel": PLAYERS_COPY["roles"][role],
        "city": row["city"],
        "aboutMe": row["aboutMe"],
        "ratingText": rating_text(row),
        "connection": connection,
        "blocked": await pair_block_state(db, actor["userId"], row["userId"]),
        "target": player_target(row),
    }
