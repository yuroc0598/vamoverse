from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.domains.accounts.service.names import reader_names
from app.domains.accounts.service.visibility import display_area, readable_lines_many
from app.domains.connections.copy import FOLLOW_COPY
from app.domains.connections.repo import connections as conn_repo
from app.domains.connections.repo import follows as repo
from app.domains.notifications.service.outbox import enqueue
from app.domains.students.service.blocks import either_blocked, lock_block_pair, pair_block_state
from app.shared.names import first_name
from app.shared.wording import CONNECT_COPY, PLAYERS_COPY

if TYPE_CHECKING:
    from app.core.paging import PageRequest
    from app.domains.accounts.types import Actor, ReaderName
    from app.domains.connections.types import (
        FollowCounts,
        FollowedPerson,
        FollowPair,
        FollowResult,
        FollowSource,
        PersonRow,
    )

LIMIT = 3

_CONNECTION_SOURCE: dict[str, str] = {"tap": "follow", "request": "request", "booking": "booking", "qr": "follow"}


def _ordered(a: str, b: str) -> tuple[str, str]:
    return (a, b) if a < b else (b, a)


async def lock_pair(t: Db, a: str, b: str) -> None:
    first, second = _ordered(a, b)
    await t.query(repo.LOCK_PAIR, [f"follow-pair:{first}", second])


async def coming_booking_together(db: Db, a: str, b: str) -> bool:
    if a == b:
        return False
    first, second = _ordered(a, b)
    return bool(await maybe_one(db, repo.COMING_BOOKING_SQL, [first, second, clock.business_now()]))


async def pair_state(db: Db, a: str, b: str) -> FollowPair:
    first, second = _ordered(a, b)
    row = await maybe_one(db, repo.PAIR_STATE_SQL, [a, b, first, second])
    assert row is not None
    connected = bool(row["connected"])
    booking = await coming_booking_together(db, a, b)
    unlimited = connected or booking
    return {
        "following": bool(row["a_follows"]),
        "followedBy": bool(row["b_follows"]),
        "connected": connected,
        "comingBooking": booking,
        "blocked": await pair_block_state(db, a, b),
        "leftA": None if unlimited else max(0, LIMIT - row["a_count"]),
        "leftB": None if unlimited else max(0, LIMIT - row["b_count"]),
    }


async def count_pair_message(t: Db, sender: str, other: str) -> int | None:
    if sender == other:
        raise fail.bad_request(CONNECT_COPY["self"])
    await lock_pair(t, sender, other)
    first, second = _ordered(sender, other)
    row = await maybe_one(t, repo.PAIR_STATE_SQL, [sender, other, first, second])
    assert row is not None
    if row["connected"] or await coming_booking_together(t, sender, other):
        return None
    await t.query(repo.ENSURE_QUOTA_SQL, [first, second])
    quota = await maybe_one(t, repo.QUOTA_ROW_SQL, [first, second])
    assert quota is not None
    mine = quota["a_count"] if sender == first else quota["b_count"]
    if mine >= LIMIT:
        name = (await maybe_one(t, conn_repo.TARGET_USER_SQL, [other])) or {"name": "them"}
        raise fail.forbidden(text.fill(FOLLOW_COPY["limitRefused"], name=first_name(name["name"])), {"reason": "limit_reached", "messagesLeft": 0})
    col = "a_count" if sender == first else "b_count"
    await t.query(repo.BUMP_QUOTA_SQL.format(col=col), [first, second])
    return LIMIT - mine - 1


async def _insert_connection(t: Db, a: str, b: str, source: FollowSource) -> None:
    first, second = _ordered(a, b)
    await t.query(conn_repo.INSERT_CONNECTION_SQL, [first, second, _CONNECTION_SOURCE[source]])


async def _mutual(t: Db, a: str, b: str) -> bool:
    row = await maybe_one(t, repo.PAIR_STATE_SQL, [a, b, *_ordered(a, b)])
    return bool(row and row["a_follows"] and row["b_follows"])


async def follow_pair(t: Db, a: str, b: str, source: FollowSource) -> None:
    if a == b:
        return
    await t.query(repo.INSERT_FOLLOW_SQL, [a, b, source])
    await t.query(repo.INSERT_FOLLOW_SQL, [b, a, source])
    await _insert_connection(t, a, b, source)


async def require_followable(db: Db, user_id: str) -> str:
    target = await maybe_one(db, repo.ONBOARDED_ADULT_SQL, [user_id])
    if target is None:
        raise fail.not_found("Person")
    return target["name"]


async def _target_first_name(db: Db, user_id: str) -> str:
    return first_name(await require_followable(db, user_id))


async def follow_in_tx(t: Db, follower_id: str, followed_id: str, source: FollowSource, follower_name: str) -> FollowResult:
    before = await maybe_one(t, repo.PAIR_STATE_SQL, [follower_id, followed_id, *_ordered(follower_id, followed_id)])
    assert before is not None
    created = not before["a_follows"]
    await t.query(repo.INSERT_FOLLOW_SQL, [follower_id, followed_id, source])
    connected = await _mutual(t, follower_id, followed_id)
    if connected:
        await _insert_connection(t, follower_id, followed_id, source)
    if created:
        await enqueue(
            t,
            {
                "userId": followed_id,
                "kind": "follow.new",
                "title": text.fill(FOLLOW_COPY["followTitle"], name=follower_name),
                "body": FOLLOW_COPY["followBody"],
                "link": "/me/followers",
                "dedupeKey": f"follow.new:{follower_id}:{followed_id}",
            },
        )
    return {"following": True, "connected": connected, "created": created}


async def follow(db: Db, actor: Actor, user_id: str, source: FollowSource) -> FollowResult:
    if not actor["phoneVerified"]:
        raise fail.forbidden(CONNECT_COPY["verifyPhone"], {"reason": "phone_not_verified"})
    if user_id == actor["userId"]:
        raise fail.bad_request(CONNECT_COPY["self"])
    await require_followable(db, user_id)
    if await either_blocked(db, actor["userId"], user_id):
        raise fail.forbidden(text.fill(FOLLOW_COPY["cantFollow"], name=await _target_first_name(db, user_id)), {"reason": "blocked_pair"})
    async with tx() as t:
        await lock_block_pair(t, actor["userId"], user_id)
        await lock_pair(t, actor["userId"], user_id)
        if await either_blocked(t, actor["userId"], user_id):
            raise fail.forbidden(text.fill(FOLLOW_COPY["cantFollow"], name=await _target_first_name(t, user_id)), {"reason": "blocked_pair"})
        await require_followable(t, user_id)
        return await follow_in_tx(t, actor["userId"], user_id, source, actor["displayName"])


async def unfollow(db: Db, actor: Actor, user_id: str) -> None:
    async with tx() as t:
        await lock_pair(t, actor["userId"], user_id)
        before = await maybe_one(t, repo.PAIR_STATE_SQL, [actor["userId"], user_id, *_ordered(actor["userId"], user_id)])
        was_connected = bool(before and before["connected"])
        await t.query(repo.DELETE_FOLLOW_SQL, [actor["userId"], user_id])
        if was_connected and not await _mutual(t, actor["userId"], user_id):
            first, second = _ordered(actor["userId"], user_id)
            await t.query(repo.DELETE_CONNECTION_SQL, [first, second])
            await t.query(repo.ENSURE_QUOTA_SQL, [first, second])
            await t.query(repo.ZERO_COUNTS_SQL, [first, second])


def _person(raw: PersonRow, following: bool, followed_by: bool, connected: bool, lines: dict[str, bool] | None, show: bool) -> FollowedPerson:
    return {
        "userId": raw["userId"],
        "name": raw["name"],
        "username": raw["username"],
        "showUsername": show,
        "photoUrl": raw["photoUrl"],
        "city": display_area(lines, raw["city"]),
        "roleLabel": PLAYERS_COPY["roles"][raw["role"]],
        "following": following,
        "followedBy": followed_by,
        "connected": connected,
    }


def _shown(twins: dict[str, ReaderName], user_id: str) -> bool:
    twin = twins.get(user_id)
    return bool(twin and twin["showUsername"])


async def following_list(db: Db, actor: Actor, page: PageRequest | None = None) -> tuple[list[FollowedPerson], str | None]:
    rows = await db.query(repo.FOLLOWING_LIST_SQL, [actor["userId"]])
    seen = await readable_lines_many(db, actor["userId"], [r["person"]["userId"] for r in rows])
    twins = await reader_names(db, actor["userId"], [r["person"]["userId"] for r in rows])
    people: list[FollowedPerson] = []
    for r in rows:
        connected = bool(r["connected"])
        people.append(_person(r["person"], True, connected, connected, seen.get(r["person"]["userId"]), _shown(twins, r["person"]["userId"])))
    return (people, None) if page is None else page.cut(people, lambda person: person["userId"])


async def followers_list(db: Db, actor: Actor, page: PageRequest | None = None) -> tuple[list[FollowedPerson], str | None]:
    rows = await db.query(repo.FOLLOWERS_LIST_SQL, [actor["userId"]])
    seen = await readable_lines_many(db, actor["userId"], [r["person"]["userId"] for r in rows])
    twins = await reader_names(db, actor["userId"], [r["person"]["userId"] for r in rows])
    people: list[FollowedPerson] = []
    for r in rows:
        person = _person(
            r["person"], not bool(r["follow_back"]), True, bool(r["connected"]), seen.get(r["person"]["userId"]), _shown(twins, r["person"]["userId"])
        )
        person["isNew"] = bool(r["is_new"])
        people.append(person)
    return (people, None) if page is None else page.cut(people, lambda person: person["userId"])


async def connected_list(db: Db, actor: Actor, page: PageRequest | None = None) -> tuple[list[FollowedPerson], str | None]:
    rows = await db.query(repo.CONNECTED_LIST_SQL, [actor["userId"]])
    seen = await readable_lines_many(db, actor["userId"], [r["person"]["userId"] for r in rows])
    twins = await reader_names(db, actor["userId"], [r["person"]["userId"] for r in rows])
    people: list[FollowedPerson] = []
    for r in rows:
        people.append(_person(r["person"], True, True, True, seen.get(r["person"]["userId"]), _shown(twins, r["person"]["userId"])))
    return (people, None) if page is None else page.cut(people, lambda person: person["userId"])


async def follow_counts_for(db: Db, user_id: str) -> FollowCounts:
    row = await maybe_one(db, repo.FOLLOW_COUNTS_SQL, [user_id])
    assert row is not None
    return {"following": row["following"], "followers": row["followers"], "connected": row["connected"], "newFollowers": row["new_followers"]}


async def follow_counts(db: Db, actor: Actor) -> FollowCounts:
    return await follow_counts_for(db, actor["userId"])


async def mark_followers_seen(db: Db, actor: Actor) -> None:
    await db.query(repo.MARK_FOLLOWERS_SEEN_SQL, [actor["userId"]])
