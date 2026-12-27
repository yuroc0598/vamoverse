from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ratelimit import enforce_rate_limit
from app.domains.accounts.repo import visibility as visibility_repo
from app.domains.accounts.service.players import display_age
from app.domains.accounts.service.visibility import readable_lines
from app.domains.bookings.service.family_invites import known_children
from app.domains.connections.service.connections import connection_states
from app.domains.connections.service.follows import follow_counts_for, pair_state
from app.domains.find.repo import players as repo
from app.domains.find.service.people_search import search_for_people
from app.domains.find.service.player_visibility import player_target, role_of
from app.domains.students.service.blocks import pair_block_state
from app.domains.students.service.groups import rating_text
from app.shared.names import first_name
from app.shared.wording import PLAYERS_COPY

if TYPE_CHECKING:
    from app.core.paging import PageRequest
    from app.domains.accounts.types import Actor
    from app.domains.find.types import PeoplePage, PersonChild, PersonInvite, PlayerProfile, PlayerSearchOptions


async def search_players(
    db: Db, actor: Actor, query: str, options: PlayerSearchOptions | Mapping[str, Any] | None, page: PageRequest | None = None
) -> PeoplePage:
    return await search_for_people(db, actor, query, "find", page, options)


async def kid_cards(db: Db, player_ids: list[str]) -> list[PersonChild]:
    today = str(clock.business_now().date())
    cards = []
    for k in await db.query(repo.KID_CARDS_SQL, [player_ids]):
        age = display_age(k, today)
        rating = rating_text(k)
        parts = [str(age)] if age is not None else []
        if rating:
            parts.append(rating)
        cards.append({"playerId": k["playerId"], "name": first_name(k["name"]), "photoUrl": k["photoUrl"], "line": " · ".join(parts)})
    return cards


async def player_profile(db: Db, actor: Actor, user_id: str) -> PlayerProfile:
    await enforce_rate_limit(db, f"players.profile:{actor['userId']}", 120, 60)
    row = await maybe_one(db, repo.PROFILE_OPEN_SQL, [user_id])
    if row is None:
        raise fail.not_found("Person")
    blocked = await pair_block_state(db, actor["userId"], row["userId"])
    connection = (await connection_states(db, actor["userId"], [row["userId"]])).get(row["userId"])
    pair = await pair_state(db, actor["userId"], row["userId"])
    counts = await follow_counts_for(db, row["userId"])
    lines = await readable_lines(db, actor["userId"], row["userId"])
    role = role_of(row)
    kids = await maybe_one(db, repo.JUNIOR_COUNT_SQL, [row["userId"]])
    assert kids is not None
    invite: PersonInvite | None = None
    children: list[PersonChild] | None = None
    if (
        actor["userId"] != row["userId"]
        and blocked == "none"
        and actor["providerId"] is not None
        and await maybe_one(db, visibility_repo.COACHES_FAMILY, [actor["userId"], row["userId"]])
    ):
        kids_known = await known_children(db, actor["providerId"], row["userId"])
        if kids_known:
            invite = {"players": [{"playerId": k["playerId"], "name": k["firstName"]} for k in kids_known]}
            children = await kid_cards(db, [k["playerId"] for k in kids_known])
        else:
            me_player = await maybe_one(db, repo.SELF_PLAYER_SQL, [row["userId"]])
            if me_player is not None:
                invite = {"players": [{"playerId": me_player["playerId"], "name": first_name(me_player["name"])}]}
    return {
        "userId": row["userId"],
        "name": row["name"],
        "username": row["username"],
        "photoUrl": row["photoUrl"],
        "role": role,
        "roleLabel": PLAYERS_COPY["roles"][role],
        "city": row["city"] if lines["city"] else None,
        "aboutMe": (row["coachBio"] or row["aboutMe"]) if lines["aboutMe"] else None,
        "ratingText": rating_text(row) if lines["rating"] else None,
        "childCount": kids["n"] if lines.get("family", False) else None,
        "invite": invite,
        "children": children,
        "connection": connection,
        "blocked": blocked,
        "target": player_target(row),
        "follow": {"following": pair["following"], "followedBy": pair["followedBy"], "connected": pair["connected"]},
        "followCounts": {"following": counts["following"], "followers": counts["followers"]} if lines["followCounts"] else None,
    }
