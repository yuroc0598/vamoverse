from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from app.core import clock, text
from app.core.db import Db, in_transaction, maybe_one, tx
from app.core.errors import AppError, fail
from app.core.ids import new_id, next_message_id
from app.core.ratelimit import enforce_rate_limit
from app.domains.accounts.service.visibility import display_area, readable_lines_many
from app.domains.chat.service.threads import one_to_one_thread
from app.domains.connections.repo import connections as repo
from app.domains.connections.repo import follows as follows_repo
from app.domains.connections.service import follows as follow_service
from app.domains.notifications.service.outbox import enqueue
from app.domains.students.service.blocks import block_user, either_blocked, lock_block_pair
from app.shared.names import first_name
from app.shared.wording import CONNECT_COPY, PLAYERS_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.connections.types import (
        AcceptResult,
        BlockReport,
        ConnectionState,
        FollowSource,
        HideResult,
        IncomingRequest,
        IncomingRequestRow,
        OpenRequest,
        OutgoingRequest,
        PastInvitation,
        PersonRow,
        RequestPerson,
        RequestResult,
        RequestsList,
        Source,
    )

LIVE_DAYS = 30

_FOLLOW_SOURCE: dict[Source, FollowSource] = {"invite": "booking", "request": "request", "booking": "booking", "phone_invite": "booking", "follow": "tap"}


def _ordered(a: str, b: str) -> tuple[str, str]:
    return (a, b) if a < b else (b, a)


def _live_cutoff() -> datetime:
    return clock.business_now() - timedelta(days=LIVE_DAYS)


async def _connect_rows(t: Db, a: str, b: str, source: Source) -> dict[str, bool]:
    first, second = _ordered(a, b)
    rows = await t.query(repo.INSERT_CONNECTION_SQL, [first, second, source])
    await follow_service.follow_pair(t, a, b, _FOLLOW_SOURCE[source])
    if rows:
        await t.query(repo.ACCEPT_REQUESTS_SQL, [first, second])
    return {"created": bool(rows)}


async def _connect(db: Db, a: str, b: str, source: Source) -> dict[str, bool]:
    if a == b:
        return {"created": False}
    if in_transaction(db):
        await follow_service.lock_pair(db, a, b)
        return await _connect_rows(db, a, b, source)
    async with tx() as t:
        await follow_service.lock_pair(t, a, b)
        return await _connect_rows(t, a, b, source)


async def is_connected(db: Db, a: str, b: str) -> bool:
    if a == b:
        return True
    first, second = _ordered(a, b)
    return bool(await maybe_one(db, repo.IS_CONNECTED_SQL, [first, second]))


async def connect_client(db: Db, provider_id: str, player_id: str, source: Source) -> None:
    r = await maybe_one(db, repo.COACH_ADULT_SQL, [provider_id, player_id])
    if r is not None:
        await _connect(db, r["coach"], r["adult"], source)


async def require_connected_player(db: Db, provider_id: str, player_id: str) -> None:
    r = await maybe_one(db, repo.CONNECTED_PLAYER_SQL, [provider_id, player_id])
    if r is None:
        raise fail.not_found("Player")
    if not await is_connected(db, r["coach"], r["adult"]):
        raise not_connected(r["name"])


def not_connected(name: str) -> AppError:
    return fail.forbidden(text.fill(CONNECT_COPY["notConnected"], name=name), {"reason": "not_connected"})


async def connection_states(db: Db, user_id: str, others: list[str]) -> dict[str, ConnectionState]:
    states: dict[str, ConnectionState] = dict.fromkeys(others)
    if not others:
        return states
    rows = await db.query(repo.CONNECTION_STATES_SQL, [user_id, others, _live_cutoff()])
    rank = {"connected": 3, "received": 2, "sent": 1}
    for r in rows:
        now = states.get(r["other"])
        if now is None or rank[r["state"]] > rank[now]:
            states[r["other"]] = r["state"]
    return states


async def _open_request_between(db: Db, from_id: str, to_id: str) -> OpenRequest | None:
    return await maybe_one(db, repo.OPEN_REQUEST_SQL, [from_id, to_id, _live_cutoff()])


async def request_connection(db: Db, actor: Actor, user_id: str, note: str | None) -> RequestResult:
    if not actor["phoneVerified"]:
        raise fail.forbidden(CONNECT_COPY["verifyPhone"], {"reason": "phone_not_verified"})
    if user_id == actor["userId"]:
        raise fail.bad_request(CONNECT_COPY["self"])
    target = await maybe_one(db, repo.TARGET_USER_SQL, [user_id])
    if target is None:
        raise fail.not_found("Person")
    if await is_connected(db, actor["userId"], user_id):
        raise fail.conflict(text.fill(CONNECT_COPY["already"], name=target["name"]), {"reason": "connected"})
    await follow_service.require_followable(db, user_id)
    if await either_blocked(db, actor["userId"], user_id):
        raise fail.not_found("Person")
    opened = await _open_request_between(db, actor["userId"], user_id)
    if opened is not None and not opened["mine"]:
        raise fail.conflict(text.fill(CONNECT_COPY["theyAsked"], name=target["name"]), {"reason": "they_asked"})
    if opened is not None:
        return {"requestId": opened["id"], "state": "sent"}
    await enforce_connection_request_limit(db, actor["userId"])
    request_id = await _request_in_tx(actor, user_id, note)
    if request_id is not None:
        return {"requestId": request_id, "state": "sent"}
    raced = await _open_request_between(db, actor["userId"], user_id)
    if raced is not None and not raced["mine"]:
        raise fail.conflict(text.fill(CONNECT_COPY["theyAsked"], name=target["name"]), {"reason": "they_asked"})
    if raced is not None:
        return {"requestId": raced["id"], "state": "sent"}
    raise fail.conflict(text.fill(CONNECT_COPY["already"], name=target["name"]), {"reason": "connected"})


async def _request_in_tx(actor: Actor, user_id: str, note: str | None) -> str | None:
    async with tx() as t:
        await lock_block_pair(t, actor["userId"], user_id)
        await follow_service.lock_pair(t, actor["userId"], user_id)
        if await either_blocked(t, actor["userId"], user_id):
            raise fail.not_found("Person")
        await follow_service.require_followable(t, user_id)
        request_id = await insert_connection_request(t, actor, user_id, note)
        if request_id is not None:
            await t.query(follows_repo.INSERT_FOLLOW_SQL, [actor["userId"], user_id, "request"])
        return request_id


async def enforce_connection_request_limit(db: Db, user_id: str) -> None:
    await enforce_rate_limit(db, f"connections.request:{user_id}", 20, 86400)


async def insert_connection_request(t: Db, actor: Actor, user_id: str, note: str | None) -> str | None:
    first, second = _ordered(actor["userId"], user_id)
    await t.query(repo.EXPIRE_REQUESTS_SQL, [first, second, _live_cutoff()])
    inserted = await maybe_one(t, repo.INSERT_REQUEST_SQL, [new_id("crq"), actor["userId"], user_id, note])
    if inserted is None:
        return None
    await enqueue(
        t,
        {
            "userId": user_id,
            "kind": "connection.request",
            "title": text.fill(CONNECT_COPY["requestTitle"], name=actor["displayName"]),
            "body": note if note is not None else CONNECT_COPY["requestBody"],
            "link": "/messages?filter=requests",
            "dedupeKey": f"connection.request:{inserted['id']}",
        },
    )
    return inserted["id"]


async def _incoming(t: Db, actor: Actor, request_id: str, lock_pair: bool = False) -> IncomingRequestRow:
    args = [request_id, actor["userId"], _live_cutoff()]
    if lock_pair:
        pending = await maybe_one(t, repo.PENDING_SENDER_SQL, args)
        if pending is None:
            raise fail.not_found("Request")
        await lock_block_pair(t, actor["userId"], pending["sender"])
    r = await maybe_one(t, repo.INCOMING_ONE_SQL, args)
    if r is None:
        raise fail.not_found("Request")
    return r


async def accept_request(_db: Db, actor: Actor, request_id: str) -> AcceptResult:
    async with tx() as t:
        r = await _incoming(t, actor, request_id, lock_pair=True)
        if await either_blocked(t, actor["userId"], r["fromUserId"]):
            raise fail.not_found("Request")
        await t.query(repo.ACCEPT_ONE_SQL, [r["id"]])
        await _connect(t, actor["userId"], r["fromUserId"], "request")
        thread_id = await one_to_one_thread(t, actor["userId"], r["fromUserId"])
        if not await maybe_one(t, repo.THREAD_MESSAGES_SQL, [thread_id]):
            body = text.fill(CONNECT_COPY["sysConnected"], a=first_name(r["fromName"]), b=first_name(actor["displayName"]))
            await t.query(repo.INSERT_CONNECTED_MESSAGE_SQL, [next_message_id(), thread_id, body])
            await t.query(repo.TOUCH_CONVERSATION_SQL, [thread_id])
        await enqueue(
            t,
            {
                "userId": r["fromUserId"],
                "kind": "connection.accepted",
                "title": text.fill(CONNECT_COPY["acceptedTitle"], name=actor["displayName"]),
                "body": CONNECT_COPY["acceptedBody"],
                "link": f"/messages/{thread_id}",
                "dedupeKey": f"connection.accepted:{r['id']}",
            },
        )
        return {"threadId": thread_id}


async def decline_request(_db: Db, actor: Actor, request_id: str) -> None:
    async with tx() as t:
        r = await _incoming(t, actor, request_id)
        await t.query(repo.DECLINE_ONE_SQL, [r["id"]])


async def block_request_in_tx(t: Db, actor: Actor, request_id: str, report: BlockReport | None) -> str:
    r = await _incoming(t, actor, request_id, lock_pair=True)
    await t.query(repo.DECLINE_ONE_SQL, [r["id"]])
    if report is not None:
        await t.query(repo.INSERT_REPORT_SQL, [new_id("rpt"), actor["userId"], r["fromUserId"], report["reason"] or None])
    await block_user(t, actor["userId"], r["fromUserId"])
    return r["fromUserId"]


async def block_request(db: Db, actor: Actor, request_id: str, report: BlockReport | None) -> str:
    async with tx() as t:
        return await block_request_in_tx(t, actor, request_id, report)


def _person(raw: PersonRow, lines: dict[str, bool] | None) -> RequestPerson:
    return {
        "userId": raw["userId"],
        "name": raw["name"],
        "username": raw["username"],
        "photoUrl": raw["photoUrl"],
        "city": display_area(lines, raw["city"]),
        "roleLabel": PLAYERS_COPY["roles"][raw["role"]],
    }


async def list_requests(db: Db, actor: Actor) -> RequestsList:
    cutoff = _live_cutoff()
    incoming_rows = await db.query(repo.INCOMING_REQUESTS_SQL, [actor["userId"], cutoff])
    outgoing_rows = await db.query(repo.OUTGOING_REQUESTS_SQL, [actor["userId"], cutoff])
    seen = await readable_lines_many(db, actor["userId"], [r["person"]["userId"] for r in (*incoming_rows, *outgoing_rows)])
    incoming: list[IncomingRequest] = [
        {"requestId": r["requestId"], "person": _person(r["person"], seen.get(r["person"]["userId"])), "note": r["note"], "sentAt": r["sentAt"]}
        for r in incoming_rows
    ]
    outgoing: list[OutgoingRequest] = [
        {"requestId": r["requestId"], "person": _person(r["person"], seen.get(r["person"]["userId"])), "sentAt": r["sentAt"]} for r in outgoing_rows
    ]
    return {"incoming": incoming, "outgoing": outgoing, "past": await _list_past_invitations(db, actor)}


async def _list_past_invitations(db: Db, actor: Actor) -> list[PastInvitation]:
    rows = await db.query(repo.PAST_INVITATIONS_SQL, [actor["userId"]])
    seen = await readable_lines_many(db, actor["userId"], [r["person"]["userId"] for r in rows])
    return [
        {
            "requestId": r["requestId"],
            "person": _person(r["person"], seen.get(r["person"]["userId"])),
            "note": r["note"],
            "status": r["status"],
            "direction": r["direction"],
            "decidedAt": r["decidedAt"],
        }
        for r in rows
    ]


async def hide_invitation(db: Db, actor: Actor, request_id: str) -> HideResult:
    party = await maybe_one(db, repo.REQUEST_PARTY_SQL, [request_id, actor["userId"]])
    if party is None:
        raise fail.not_found("Request")
    await db.query(repo.HIDE_INVITATION_SQL, [request_id, actor["userId"]])
    return {"hidden": True}
