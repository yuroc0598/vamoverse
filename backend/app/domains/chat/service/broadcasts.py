from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.bodies import Page
from app.core.db import Db, tx
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.core.log import logger
from app.core.paging import PageRequest
from app.domains.accounts.service.names import reader_names
from app.domains.chat.repo import broadcasts as repo
from app.domains.chat.schemas import EditBroadcast, NewBroadcast
from app.domains.chat.service.adult_group import new_group
from app.domains.chat.service.sending import send_blocker, send_message
from app.domains.chat.service.threads import load_convo, one_to_one_thread
from app.domains.chat.types import (
    BroadcastAudience,
    BroadcastChanged,
    BroadcastChangedDelivery,
    BroadcastChild,
    BroadcastCreated,
    BroadcastDelivery,
    BroadcastDetail,
    BroadcastItem,
    BroadcastLookup,
    BroadcastPerson,
    BroadcastRecipient,
    BroadcastRetried,
)
from app.domains.students.service.blocks import either_blocked
from app.shared.access import need_coach

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor


def _invalid(message: str, reason: str, extra: dict[str, Any] | None = None) -> AppError:
    return AppError("invalid_input", message, {"reason": reason, **(extra or {})})


def _current(deleted: bool, body: str, row: Any) -> bool:
    if row["messageId"] is None:
        return False
    if deleted:
        return row["messageDeletedAt"] is not None
    return row["messageBody"] == body and row["messageDeletedAt"] is None


async def _names(db: Db, reader_id: str, user_ids: list[str]) -> dict[str, str]:
    found = await reader_names(db, reader_id, user_ids)
    return {user_id: (found.get(user_id) or {}).get("name") or "" for user_id in user_ids}


async def audience(db: Db, actor: Actor) -> BroadcastAudience:
    provider_id = need_coach(actor)
    accounts = [r["userId"] for r in await db.query(repo.TAUGHT_ACCOUNTS, [provider_id]) if r["userId"] != actor["userId"]]
    children: dict[str, list[BroadcastChild]] = {user_id: [] for user_id in accounts}
    for row in await db.query(repo.ACCOUNT_CHILDREN, [provider_id]):
        if row["userId"] in children:
            children[row["userId"]].append({"playerId": row["playerId"], "name": row["name"]})
    upcoming = {r["userId"] for r in await db.query(repo.ACCOUNT_ACTIVE, [provider_id, clock.business_now()])}
    states = {}
    for r in await db.query(repo.PAIR_FLAGS, [actor["userId"], accounts]):
        states[r["userId"]] = {
            "connected": r["connected"],
            "blocked": "byMe" if r["blockedByMe"] else ("byThem" if r["blockedByThem"] else "none"),
        }
    kept = [user_id for user_id in accounts if states[user_id]["blocked"] == "none"]
    names = await _names(db, actor["userId"], kept)
    photos = {r["userId"]: r["photoUrl"] for r in await db.query(repo.ACCOUNT_PHOTOS, [kept])} if kept else {}
    full = await reader_names(db, actor["userId"], kept)
    recipients: list[BroadcastRecipient] = [
        {
            "userId": user_id,
            "name": names[user_id],
            "username": (full.get(user_id) or {}).get("username"),
            "photoUrl": photos.get(user_id),
            "connected": states[user_id]["connected"],
            "children": children[user_id],
            "active": user_id in upcoming,
        }
        for user_id in kept
    ]
    recipients.sort(key=lambda r: (r["name"], r["userId"]))
    return {"total": sum(1 for r in recipients if r["active"]), "recipients": recipients}


async def _own_broadcast(db: Db, actor: Actor, broadcast_id: str) -> Any:
    provider_id = need_coach(actor)
    found: Any = await db.query(repo.BROADCAST_BY_ID, [broadcast_id])
    row = found[0] if found else None
    if not row or row["providerId"] != provider_id:
        raise fail.not_found("Broadcast")
    return row


async def _deliver_private(db: Db, actor: Actor, provider_id: str, broadcast_id: str, body: str, user_id: str) -> tuple[str, str | None, str]:
    if await either_blocked(db, actor["userId"], user_id):
        await db.query(repo.INSERT_DELIVERY, [broadcast_id, user_id, None, None, "gone"])
        return user_id, None, "gone"
    thread_id: str | None = None
    try:
        thread_id = await one_to_one_thread(db, actor["userId"], user_id)
        message = await send_message(db, actor, thread_id, body)
    except AppError:
        if await either_blocked(db, actor["userId"], user_id):
            await db.query(repo.INSERT_DELIVERY, [broadcast_id, user_id, thread_id, None, "gone"])
            return user_id, None, "gone"
        await db.query(repo.INSERT_DELIVERY, [broadcast_id, user_id, thread_id, None, "failed"])
        return user_id, None, "failed"
    except Exception as error:
        logger.error("broadcast.delivery_failed", {"broadcastId": broadcast_id, "userId": user_id, "error": error})
        await db.query(repo.INSERT_DELIVERY, [broadcast_id, user_id, thread_id, None, "failed"])
        return user_id, None, "failed"
    await db.query(repo.INSERT_DELIVERY, [broadcast_id, user_id, thread_id, message["id"], "sent"])
    return user_id, message["id"], "sent"


async def create_broadcast(db: Db, actor: Actor, data: NewBroadcast) -> BroadcastCreated:
    provider_id = need_coach(actor)
    seen = await audience(db, actor)
    by_id = {r["userId"]: r for r in seen["recipients"]}
    excluded = set(data.excluded_user_ids or [])
    included = [u for u in (data.included_user_ids or []) if u in by_id]
    final = [r["userId"] for r in seen["recipients"] if r["active"] and r["userId"] not in excluded]
    final += [u for u in included if u not in final]
    if not final:
        raise _invalid("Pick at least one person.", "no_recipients")
    mode = data.mode
    name = (data.name or "").strip()
    if mode == "group":
        if len(final) == 1:
            mode = "private"
        else:
            if not name:
                raise _invalid("Name the group.", "name_invalid")
            unconnected = sorted(u for u in final if not by_id[u]["connected"])
            if unconnected:
                raise _invalid("Some people can’t be in a group yet.", "broadcast_group_unconnected", {"userIds": unconnected})
    broadcast_id = new_id("bc")
    if mode == "group":
        made = await new_group(actor, {"requestId": broadcast_id, "name": name, "userIds": final})
        message = await send_message(db, actor, made["threadId"], data.body)
        await db.query(repo.INSERT_BROADCAST, [broadcast_id, provider_id, actor["userId"], data.body, mode, made["threadId"]])
        for user_id in final:
            await db.query(repo.INSERT_DELIVERY, [broadcast_id, user_id, made["threadId"], message["id"], "sent"])
        return {"broadcastId": broadcast_id, "mode": mode, "threadId": made["threadId"], "sent": len(final), "failed": [], "gone": []}
    await db.query(repo.INSERT_BROADCAST, [broadcast_id, provider_id, actor["userId"], data.body, mode, None])
    names = await _names(db, actor["userId"], final)
    failed: list[BroadcastPerson] = []
    gone: list[BroadcastPerson] = []
    sent = 0
    for user_id in final:
        _, _, state = await _deliver_private(db, actor, provider_id, broadcast_id, data.body, user_id)
        if state == "sent":
            sent += 1
        elif state == "failed":
            failed.append({"userId": user_id, "name": names[user_id]})
        else:
            gone.append({"userId": user_id, "name": names[user_id]})
    return {"broadcastId": broadcast_id, "mode": mode, "threadId": None, "sent": sent, "failed": failed, "gone": gone}


async def list_broadcasts(db: Db, actor: Actor, page: PageRequest) -> Page[BroadcastItem]:
    provider_id = need_coach(actor)
    rows = await db.query(repo.BROADCASTS_BY_PROVIDER, [provider_id])
    items = [
        BroadcastItem(
            id=r["id"],
            body=r["body"],
            mode=r["mode"],
            threadId=r["threadId"],
            createdAt=r["createdAt"],
            editedAt=r["editedAt"],
            deleted=r["deleted"],
            sent=r["sent"],
            failed=r["failed"],
            gone=r["gone"],
            late=r["late"],
        )
        for r in rows
    ]
    return page.of(items, lambda item: item["id"])


async def broadcast_detail(db: Db, actor: Actor, broadcast_id: str) -> BroadcastDetail:
    row = await _own_broadcast(db, actor, broadcast_id)
    rows = await db.query(repo.DELIVERIES_OF, [broadcast_id])
    names = await _names(db, actor["userId"], [r["userId"] for r in rows])
    deleted = row["deletedAt"] is not None
    writable = await _writable(db, actor, list({r["threadId"] for r in rows if r["threadId"] is not None}))
    deliveries: list[BroadcastDelivery] = [
        {
            "threadId": r["threadId"],
            "messageId": r["messageId"],
            "userId": r["userId"],
            "name": names[r["userId"]],
            "state": r["state"],
            "current": _current(deleted, row["body"], r),
            "reachable": r["state"] == "sent" and r["threadId"] in writable,
        }
        for r in rows
    ]
    deliveries.sort(key=lambda d: (d["name"], d["userId"]))
    return {
        "id": row["id"],
        "body": row["body"],
        "mode": row["mode"],
        "threadId": row["threadId"],
        "createdAt": row["createdAt"],
        "editedAt": row["editedAt"],
        "deleted": deleted,
        "deliveries": deliveries,
    }


async def _writable(db: Db, actor: Actor, thread_ids: list[str]) -> set[str]:
    ok: set[str] = set()
    for thread_id in thread_ids:
        convo = await load_convo(db, thread_id)
        if convo and not await send_blocker(db, actor, convo):
            ok.add(thread_id)
    return ok


async def patch_broadcast(db: Db, actor: Actor, broadcast_id: str, data: EditBroadcast) -> BroadcastChanged:
    row = await _own_broadcast(db, actor, broadcast_id)
    if row["deletedAt"] is not None:
        raise fail.conflict("That broadcast was deleted.", {"reason": "broadcast_deleted"})
    rows = await db.query(repo.DELIVERIES_OF, [broadcast_id])
    names = await _names(db, actor["userId"], [r["userId"] for r in rows])
    writable = await _writable(db, actor, list({r["threadId"] for r in rows if r["threadId"] is not None}))
    changed = 0
    updated: dict[str, bool] = {}
    edited_threads: set[str] = set()
    async with tx() as t:
        for r in rows:
            if r["messageId"] is None or r["messageDeletedAt"] is not None or r["messageBody"] == data.body or r["threadId"] not in writable:
                updated[r["userId"]] = False
                continue
            if r["threadId"] not in edited_threads:
                await t.query(repo.COPY_BODY, [r["messageId"], r["threadId"], data.body])
                await t.query(repo.COPY_CLEAR_MENTIONS, [r["messageId"]])
                await t.query(repo.COPY_CLEAR_SPANS, [r["messageId"]])
                edited_threads.add(r["threadId"])
            updated[r["userId"]] = True
            changed += 1
        if changed:
            await t.query(repo.SET_BROADCAST_BODY, [broadcast_id, data.body])
    deliveries: list[BroadcastChangedDelivery] = [
        {
            "userId": r["userId"],
            "name": names[r["userId"]],
            "updated": updated[r["userId"]],
            "current": _current(
                False,
                data.body if changed else row["body"],
                {
                    "messageId": r["messageId"],
                    "messageBody": data.body if updated[r["userId"]] else r["messageBody"],
                    "messageDeletedAt": r["messageDeletedAt"],
                },
            ),
        }
        for r in rows
    ]
    deliveries.sort(key=lambda d: (d["name"], d["userId"]))
    return {"broadcastId": broadcast_id, "body": data.body, "changed": changed, "total": len(rows), "deliveries": deliveries}


async def delete_broadcast(db: Db, actor: Actor, broadcast_id: str) -> BroadcastChanged:
    row = await _own_broadcast(db, actor, broadcast_id)
    rows = await db.query(repo.DELIVERIES_OF, [broadcast_id])
    names = await _names(db, actor["userId"], [r["userId"] for r in rows])
    targets = [r for r in rows if r["messageId"] is not None and r["messageDeletedAt"] is None]
    if not targets:
        if row["deletedAt"] is None:
            await db.query(repo.SET_BROADCAST_DELETED, [broadcast_id])
        deliveries: list[BroadcastChangedDelivery] = [
            {"userId": r["userId"], "name": names[r["userId"]], "updated": False, "current": _current(True, row["body"], r)} for r in rows
        ]
        deliveries.sort(key=lambda d: (d["name"], d["userId"]))
        return {"broadcastId": broadcast_id, "changed": 0, "total": len(rows), "deliveries": deliveries}
    writable = await _writable(db, actor, list({r["threadId"] for r in targets if r["threadId"] is not None}))
    changed = 0
    updated: dict[str, bool] = {}
    cleared_threads: set[str] = set()
    async with tx() as t:
        for r in targets:
            if r["threadId"] not in writable:
                updated[r["userId"]] = False
                continue
            if r["threadId"] not in cleared_threads:
                await t.query(repo.COPY_DELETE, [r["messageId"], r["threadId"]])
                await t.query(repo.COPY_CLEAR_REACTIONS, [r["messageId"]])
                await t.query(repo.COPY_CLEAR_PIN, [r["threadId"], r["messageId"]])
                cleared_threads.add(r["threadId"])
            updated[r["userId"]] = True
            changed += 1
        if changed:
            if row["deletedAt"] is None:
                await t.query(repo.SET_BROADCAST_DELETED, [broadcast_id])
        else:
            raise fail.conflict("Nobody can receive this change right now.", {"reason": "broadcast_nowhere"})
    for r in rows:
        updated.setdefault(r["userId"], False)
    deliveries: list[BroadcastChangedDelivery] = [
        {
            "userId": r["userId"],
            "name": names[r["userId"]],
            "updated": updated[r["userId"]],
            "current": _current(
                True,
                row["body"],
                {
                    "messageId": r["messageId"],
                    "messageBody": r["messageBody"],
                    "messageDeletedAt": True if updated[r["userId"]] else r["messageDeletedAt"],
                },
            ),
        }
        for r in rows
    ]
    deliveries.sort(key=lambda d: (d["name"], d["userId"]))
    return {"broadcastId": broadcast_id, "changed": changed, "total": len(rows), "deliveries": deliveries}


async def retry_broadcast(db: Db, actor: Actor, broadcast_id: str) -> BroadcastRetried:
    row = await _own_broadcast(db, actor, broadcast_id)
    if row["deletedAt"] is not None:
        raise fail.conflict("That broadcast was deleted.", {"reason": "broadcast_deleted"})
    rows = [r for r in await db.query(repo.DELIVERIES_OF, [broadcast_id]) if r["state"] == "failed"]
    names = await _names(db, actor["userId"], [r["userId"] for r in rows])
    sent = 0
    failed: list[BroadcastPerson] = []
    gone: list[BroadcastPerson] = []
    for r in rows:
        if await either_blocked(db, actor["userId"], r["userId"]):
            await db.query(repo.UPDATE_DELIVERY_STATE, [broadcast_id, r["userId"], "gone"])
            gone.append({"userId": r["userId"], "name": names[r["userId"]]})
            continue
        try:
            message = await send_message(db, actor, r["threadId"], row["body"])
        except AppError:
            if await either_blocked(db, actor["userId"], r["userId"]):
                await db.query(repo.UPDATE_DELIVERY_STATE, [broadcast_id, r["userId"], "gone"])
                gone.append({"userId": r["userId"], "name": names[r["userId"]]})
            else:
                failed.append({"userId": r["userId"], "name": names[r["userId"]]})
            continue
        except Exception as error:
            logger.error("broadcast.redelivery_failed", {"broadcastId": broadcast_id, "userId": r["userId"], "error": error})
            failed.append({"userId": r["userId"], "name": names[r["userId"]]})
            continue
        await db.query(repo.UPDATE_DELIVERY_MESSAGE, [broadcast_id, r["userId"], message["id"], "sent"])
        sent += 1
    return {"sent": sent, "failed": failed, "gone": gone}


async def broadcast_for_message(db: Db, thread_id: str, message_id: str) -> BroadcastLookup | None:
    found: Any = await db.query(repo.LOOKUP_BY_MESSAGE, [message_id, thread_id])
    if not found:
        return None
    row = found[0]
    seen = {"messageId": message_id, "messageBody": row["messageBody"], "messageDeletedAt": row["messageDeletedAt"]}
    return {"broadcastId": row["broadcastId"], "mode": row["mode"], "deleted": row["deleted"], "current": _current(row["deleted"], row["body"], seen)}


async def sync_group_broadcast_from_message(t: Db, thread_id: str, message_id: str, body: str | None) -> dict[str, str] | None:
    links = await t.query(repo.GROUP_DELIVERIES_OF_MESSAGE, [message_id, thread_id])
    if not links:
        return None
    found: Any = await t.query(repo.BROADCAST_BY_ID, [links[0]["broadcastId"]])
    row = found[0] if found else None
    if not row:
        return None
    if body is None:
        if row["deletedAt"] is None:
            await t.query(repo.SET_BROADCAST_DELETED, [row["id"]])
    elif row["deletedAt"] is None and body != row["body"]:
        await t.query(repo.SET_BROADCAST_BODY, [row["id"], body])
    return {"broadcastId": row["id"]}
