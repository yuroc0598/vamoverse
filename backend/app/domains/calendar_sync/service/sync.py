from __future__ import annotations

import asyncio
from datetime import timedelta
from typing import TYPE_CHECKING, Any, Literal

from app.core import background, clock
from app.core.db import Db, db, maybe_one
from app.core.errors import AppError, fail
from app.core.log import logger
from app.domains.calendar_sync.repo import connections as store
from app.domains.calendar_sync.repo import sync as repo
from app.domains.calendar_sync.service import grouping, oauth, providers
from app.domains.calendar_sync.types import Provider, SyncEntry

if TYPE_CHECKING:
    from fastapi import Request, Response

type SyncOutcome = Literal["synced", "skipped", "needs_permission", "gone"]

LEASE_MINUTES = 5
RETRY_ATTEMPTS = 3

_followup_lock = asyncio.Lock()


def pending_removal(ref: str, ids: list[str]) -> str:
    return f"remove:{ref}|{','.join(ids)}"


def removal_ref(cursor: str | None) -> str | None:
    if not cursor or not cursor.startswith("remove:") or len(cursor) <= 7:
        return None
    return cursor[7:].split("|", 1)[0] or None


def removal_ids(cursor: str | None) -> list[str]:
    if not cursor or "|" not in cursor:
        return []
    tail = cursor.split("|", 1)[1]
    return tail.split(",") if tail else []


def _code_of(error: BaseException) -> str:
    return error.code if isinstance(error, AppError) else type(error).__name__


async def _attempt(db: Db, user_id: str, provider: Provider, method: str, path: str, body: Any | None = None) -> Any:
    waits = 0
    while True:
        try:
            return await oauth.call_provider(db, user_id, provider, method, path, body)
        except AppError as error:
            if error.code != "unavailable" or error.reason != "provider_unreachable" or waits >= RETRY_ATTEMPTS:
                raise
            waits += 1
            wait = (error.details or {}).get("retryAfter", 5)
            await asyncio.sleep(min(wait if isinstance(wait, int) and wait > 0 else 5, 60))


async def _calendar_gone(db: Db, user_id: str, provider: Provider, ref: str) -> bool:
    try:
        await oauth.call_provider(db, user_id, provider, "GET", providers.one_path(provider, ref))
    except AppError as error:
        if error.code == "conflict" and error.reason == "calendar_gone":
            return True
        raise
    return False


async def _remove_event(db: Db, user_id: str, provider: Provider, ref: str, event_id: str) -> None:
    try:
        await _attempt(db, user_id, provider, "DELETE", providers.event_path(provider, ref, event_id))
    except AppError as error:
        if error.code == "conflict" and error.reason == "calendar_gone" and not await _calendar_gone(db, user_id, provider, ref):
            return
        raise


async def _create_event(db: Db, user_id: str, provider: Provider, ref: str, entry: SyncEntry, digest: str) -> None:
    body = providers.google_body(entry["uid"], entry) if provider == "google" else providers.outlook_body(entry["uid"], entry)
    try:
        made = await _attempt(db, user_id, provider, "POST", providers.events_path(provider, ref), body)
    except AppError as error:
        if error.code == "conflict" and error.reason == "duplicate":
            if provider == "google":
                event_id = providers.google_event_id(entry["uid"])
                await _attempt(db, user_id, provider, "PUT", providers.event_path(provider, ref, event_id), body)
                await db.query(repo.UPSERT_EVENT, [user_id, provider, entry["uid"], event_id, digest])
                return
            existing = (error.details or {}).get("existingId")
            if isinstance(existing, str) and existing:
                await db.query(repo.UPSERT_EVENT, [user_id, provider, entry["uid"], existing, digest])
                return
            logger.warn("calendar-sync.outlook duplicate skipped", {"provider": provider})
            return
        if error.code == "conflict" and error.reason == "calendar_gone" and not await _calendar_gone(db, user_id, provider, ref):
            raise fail.unavailable("The calendar provider can't be reached right now.", {"reason": "provider_unreachable", "retryAfter": 5}) from None
        raise
    event_id = made.get("id") if isinstance(made, dict) else None
    if not event_id:
        if provider == "google":
            event_id = providers.google_event_id(entry["uid"])
        else:
            raise fail.unavailable("The calendar provider can't be reached right now.", {"reason": "provider_unreachable", "retryAfter": 5})
    await db.query(repo.UPSERT_EVENT, [user_id, provider, entry["uid"], event_id, digest])


async def _update_event(db: Db, user_id: str, provider: Provider, ref: str, entry: SyncEntry, event_id: str, digest: str) -> None:
    body = providers.google_body(entry["uid"], entry) if provider == "google" else providers.outlook_body(entry["uid"], entry)
    try:
        await _attempt(db, user_id, provider, "PUT" if provider == "google" else "PATCH", providers.event_path(provider, ref, event_id), body)
    except AppError as error:
        if error.code == "conflict" and error.reason == "calendar_gone":
            if await _calendar_gone(db, user_id, provider, ref):
                raise
            await _create_event(db, user_id, provider, ref, entry, digest)
            return
        raise
    await db.query(repo.UPSERT_EVENT, [user_id, provider, entry["uid"], event_id, digest])


async def _upsert_event(db: Db, user_id: str, provider: Provider, ref: str, entry: SyncEntry, row: dict[str, Any] | None) -> None:
    digest = providers.entry_hash(entry)
    if row is not None and row["syncHash"] == digest:
        return
    if row is None:
        await _create_event(db, user_id, provider, ref, entry, digest)
    else:
        await _update_event(db, user_id, provider, ref, entry, row["providerEventId"], digest)


async def _sync_locked(db: Db, user_id: str, provider: Provider) -> SyncOutcome:
    target = await maybe_one(db, repo.SELECT_TARGET, [user_id, provider])
    if target is None or not target["calendarRef"]:
        return "skipped"
    entries = await grouping.sync_entries(db, user_id)
    rows = {row["itemUid"]: row for row in await db.query(repo.SELECT_EVENTS, [user_id, provider])}
    known = {entry["uid"] for entry in entries}
    now, ref = clock.now(), target["calendarRef"]
    for entry in entries:
        if entry["endsAt"] <= now:
            if entry["uid"] in rows:
                await db.query(repo.DELETE_EVENT, [user_id, provider, entry["uid"]])
            continue
        if entry["cancelled"]:
            if entry["uid"] in rows:
                await _remove_event(db, user_id, provider, ref, rows[entry["uid"]]["providerEventId"])
                await db.query(repo.DELETE_EVENT, [user_id, provider, entry["uid"]])
            continue
        await _upsert_event(db, user_id, provider, ref, entry, rows.get(entry["uid"]))
    for uid, row in rows.items():
        if uid not in known:
            await _remove_event(db, user_id, provider, ref, row["providerEventId"])
            await db.query(repo.DELETE_EVENT, [user_id, provider, uid])
    return "synced"


async def sync_connection(db: Db, user_id: str, provider: Provider) -> SyncOutcome:
    now = clock.now()
    lease = now + timedelta(minutes=LEASE_MINUTES)
    if not await db.query(repo.TAKE_LEASE, [user_id, provider, lease, now]):
        return "skipped"
    try:
        outcome = await _sync_locked(db, user_id, provider)
    except AppError as error:
        await db.query(repo.RELEASE, [user_id, provider, lease])
        if error.code == "conflict" and error.reason == "needs_permission":
            await db.query(store.SET_STATE, [user_id, provider, "needs_permission"])
            return "needs_permission"
        if error.code == "conflict" and error.reason == "calendar_gone":
            await db.query(store.SET_STATE, [user_id, provider, "calendar_gone"])
            return "gone"
        raise
    except Exception:
        await db.query(repo.RELEASE, [user_id, provider, lease])
        raise
    await db.query(repo.RELEASE_OK, [user_id, provider, lease, clock.now()])
    return outcome


async def sweep(db: Db) -> dict[str, int]:
    counts = {"synced": 0, "skipped": 0, "needsPermission": 0, "gone": 0, "failed": 0}
    try:
        due = await db.query(repo.DUE_CONNECTIONS, [clock.now()])
        marked = await db.query(repo.MARKED_CONNECTIONS, [clock.now()])
    except Exception as error:
        logger.error("calendar-sync.sweep failed", {"error": type(error).__name__})
        return counts
    for row in due:
        try:
            outcome = await sync_connection(db, row["userId"], row["provider"])
        except AppError as error:
            counts["failed"] += 1
            logger.error("calendar-sync.connection failed", {"provider": row["provider"], "code": error.code, "reason": error.reason or ""})
        except Exception as error:
            counts["failed"] += 1
            logger.error("calendar-sync.connection failed", {"provider": row["provider"], "code": type(error).__name__})
        else:
            counts[{"synced": "synced", "skipped": "skipped", "needs_permission": "needsPermission", "gone": "gone"}[outcome]] += 1
    for row in marked:
        try:
            done = await retry_marked(db, row["userId"], row["provider"], row["cursor"])
        except Exception as error:
            counts["failed"] += 1
            logger.error("calendar-sync.retry failed", {"provider": row["provider"], "code": _code_of(error)})
        else:
            counts["synced" if done else "failed"] += 1
    return counts


async def sync_user(db: Db, user_id: str) -> None:
    try:
        rows = await db.query(repo.USER_CONNECTIONS, [user_id])
    except Exception as error:
        logger.error("calendar-sync.user failed", {"error": type(error).__name__})
        return
    for row in rows:
        try:
            await sync_connection(db, user_id, row["provider"])
        except Exception as error:
            logger.error("calendar-sync.connection failed", {"provider": row["provider"], "code": _code_of(error)})


def after_answer(request: Request, response: Response) -> None:
    if request.method in ("GET", "HEAD", "OPTIONS") or not request.url.path.startswith("/v1/"):
        return
    if response.status_code < 200 or response.status_code >= 300:
        return
    caller = getattr(request.state, "caller", None)
    actor = caller.actor if caller else None
    if actor is not None:
        background.after("calendar-sync-user", sync_user(db, actor["userId"]))
    background.after("calendar-sync-sweep", sweep(db))


async def sweep_job() -> dict[str, int]:
    return await sweep(db)


async def tick_forever() -> None:
    while True:
        try:
            await sweep(db)
        except Exception as error:
            logger.error("calendar-sync.tick failed", {"error": type(error).__name__})
        await asyncio.sleep(60)


async def snapshot_ids(db: Db, user_id: str, provider: Provider) -> list[str]:
    entries = await grouping.sync_entries(db, user_id)
    rows = await db.query(repo.SELECT_EVENTS, [user_id, provider])
    by_uid = {entry["uid"]: entry for entry in entries}
    now = clock.now()
    ids = []
    for row in rows:
        entry = by_uid.get(row["itemUid"])
        if entry is None or entry["endsAt"] > now:
            ids.append(row["providerEventId"])
    return ids


async def remove_ids(db: Db, user_id: str, provider: Provider, ref: str, ids: list[str]) -> str:
    for event_id in ids:
        try:
            await oauth.call_provider(db, user_id, provider, "DELETE", providers.event_path(provider, ref, event_id))
        except AppError as error:
            if error.code == "conflict" and error.reason == "calendar_gone":
                if await _calendar_gone(db, user_id, provider, ref):
                    return "done"
                continue
            if error.code == "conflict" and error.reason == "needs_permission":
                return "denied"
            return "failed"
        except Exception as error:
            logger.error("calendar-sync.removal failed", {"provider": provider, "code": type(error).__name__})
            return "failed"
    return "done"


async def switch_followup(db: Db, user_id: str, provider: Provider, old_ref: str | None, snapshot: list[str]) -> None:
    async with _followup_lock:
        if old_ref:
            try:
                outcome = await remove_ids(db, user_id, provider, old_ref, snapshot)
            except Exception as error:
                logger.error("calendar-sync.followup failed", {"provider": provider, "code": _code_of(error)})
                outcome = "failed"
            if outcome == "denied":
                await db.query(repo.UNMARK, [user_id, provider, pending_removal(old_ref, snapshot)])
                await db.query(store.SET_STATE, [user_id, provider, "needs_permission"])
                return
            if outcome == "done":
                await db.query(repo.UNMARK, [user_id, provider, pending_removal(old_ref, snapshot)])
        try:
            await sync_connection(db, user_id, provider)
        except Exception as error:
            logger.error("calendar-sync.followup failed", {"provider": provider, "code": _code_of(error)})


async def removal_followup(db: Db, user_id: str, provider: Provider, ref: str) -> None:
    async with _followup_lock:
        row = await maybe_one(db, store.SELECT_CONNECTION, [user_id, provider])
        if row is None or row["state"] != "not_connected" or row["calendarRef"] != ref:
            return
        marked = removal_ref(row["cursor"])
        targets = [(marked, removal_ids(row["cursor"])), (ref, None)] if marked and marked != ref else [(ref, None)]
        for target, ids in targets:
            if ids is None:
                ids = await snapshot_ids(db, user_id, provider)
            try:
                outcome = await remove_ids(db, user_id, provider, target, ids)
            except Exception as error:
                logger.error("calendar-sync.followup failed", {"provider": provider, "code": _code_of(error)})
                return
            if outcome == "failed":
                await db.query(repo.MARK_REMOVE, [user_id, provider, pending_removal(target, ids)])
                return
            if outcome == "denied":
                logger.warn("calendar-sync.removal denied", {"provider": provider})
                break
            if marked and target == marked:
                await db.query(repo.UNMARK, [user_id, provider, row["cursor"]])
        found = await maybe_one(db, store.SELECT_TOKENS, [user_id, provider])
        if found is not None:
            await oauth.revoke_saved(provider, found["accessToken"], found["refreshToken"])
        await db.query(store.DELETE_CONNECTION, [user_id, provider])


async def retry_marked(db: Db, user_id: str, provider: Provider, cursor: str) -> bool:
    old_ref = removal_ref(cursor)
    if old_ref is None:
        await db.query(repo.UNMARK, [user_id, provider, cursor])
        return True
    async with _followup_lock:
        try:
            outcome = await remove_ids(db, user_id, provider, old_ref, removal_ids(cursor))
        except Exception as error:
            logger.error("calendar-sync.retry failed", {"provider": provider, "code": _code_of(error)})
            return False
        if outcome == "failed":
            return False
        await db.query(repo.UNMARK, [user_id, provider, cursor])
        row = await maybe_one(db, store.SELECT_CONNECTION, [user_id, provider])
        if row is None:
            return True
        if outcome == "denied":
            logger.warn("calendar-sync.removal denied", {"provider": provider})
            if row["state"] != "connected":
                await db.query(store.DELETE_CONNECTION, [user_id, provider])
            else:
                await db.query(store.SET_STATE, [user_id, provider, "needs_permission"])
            return True
        if row["state"] == "connected":
            try:
                await sync_connection(db, user_id, provider)
            except Exception as error:
                logger.error("calendar-sync.retry failed", {"provider": provider, "code": _code_of(error)})
                return False
        else:
            found = await maybe_one(db, store.SELECT_TOKENS, [user_id, provider])
            if found is not None:
                await oauth.revoke_saved(provider, found["accessToken"], found["refreshToken"])
            await db.query(store.DELETE_CONNECTION, [user_id, provider])
        return True
