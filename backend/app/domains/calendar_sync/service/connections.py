from typing import Any

from app.core import background, clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.calendar.service import provider_feed as feeds
from app.domains.calendar_sync.repo import connections as repo
from app.domains.calendar_sync.repo import sync as sync_repo
from app.domains.calendar_sync.service import config, oauth, providers, sync
from app.domains.calendar_sync.types import Calendars, ConnectionRow, Connections, Provider


def connection_row(provider: Provider, found: dict[str, Any] | None) -> ConnectionRow:
    return {
        "provider": provider,
        "available": config.available(provider),
        "state": found["state"] if found else "not_connected",
        "calendarName": found["calendarName"] if found else None,
        "lastSyncedAt": found["lastSyncedAt"] if found else None,
        "note": found["note"] if found else None,
    }


async def list_connections(db: Db, user_id: str) -> Connections:
    rows = await db.query(repo.SELECT_CONNECTIONS, [user_id])
    by_provider = {row["provider"]: row for row in rows}
    return {"providers": [connection_row(provider, by_provider.get(provider)) for provider in config.providers]}


async def claim_grant(db: Db, user_id: str, provider: Provider, grant: str) -> ConnectionRow:
    config.require_available(provider)
    found = await maybe_one(db, repo.SELECT_GRANT, [grant, provider])
    if found is None or found["expiresAt"] < clock.now():
        if found is not None:
            await db.query(repo.DELETE_GRANT, [grant])
        raise fail.conflict("That ticket has expired. Connect your calendar again.", {"reason": "grant_expired"})
    if found["userId"] != user_id:
        raise fail.conflict("That ticket belongs to another account.", {"reason": "grant_other_account"})
    if not await db.query(repo.CLAIM_GRANT, [grant, provider, user_id, clock.now()]):
        raise fail.conflict("That ticket has expired. Connect your calendar again.", {"reason": "grant_expired"})
    await db.query(repo.UPSERT_CHOOSE, [user_id, provider])
    row = await maybe_one(db, repo.SELECT_CONNECTION, [user_id, provider])
    assert row is not None
    return connection_row(provider, row)


async def list_calendars(db: Db, user_id: str, provider: Provider) -> Calendars:
    if not config.available(provider):
        raise fail.conflict("Calendar sync is not set up on this server.", {"reason": config.NOT_CONFIGURED})
    found = await maybe_one(db, repo.SELECT_CONNECTION, [user_id, provider])
    if found is None or not found["refreshToken"]:
        raise fail.conflict("Connect your calendar again.", {"reason": "needs_permission"})
    payload = await oauth.call_provider(db, user_id, provider, "GET", providers.list_path(provider))
    return {"calendars": providers.parse_calendars(provider, payload)}


async def choose_calendar(db: Db, user_id: str, provider: Provider, calendar: str) -> ConnectionRow:
    config.require_available(provider)
    found = await maybe_one(db, repo.SELECT_CONNECTION, [user_id, provider])
    if found is None or not found["refreshToken"]:
        raise fail.conflict("Connect your calendar again.", {"reason": "needs_permission"})
    payload = await oauth.call_provider(db, user_id, provider, "GET", providers.one_path(provider, calendar))
    name, writable = providers.describe_calendar(provider, payload)
    if not writable:
        raise fail.conflict("That calendar can't be written to.", {"reason": "calendar_gone"})
    target = await maybe_one(db, sync_repo.SELECT_TARGET, [user_id, provider])
    old_ref = target["calendarRef"] if target else None
    marked = sync.removal_ref(target["cursor"]) if target else None
    if marked == calendar:
        previous, snapshot = None, []
    elif marked and marked != calendar:
        assert target is not None
        previous, snapshot = marked, sync.removal_ids(target["cursor"])
    elif old_ref and old_ref != calendar:
        previous, snapshot = old_ref, await sync.snapshot_ids(db, user_id, provider)
        await db.query(sync_repo.MARK_REMOVE, [user_id, provider, sync.pending_removal(previous, snapshot)])
        await db.query(sync_repo.DELETE_ALL_EVENTS, [user_id, provider])
    else:
        previous, snapshot = None, []
    await db.query(repo.SET_CALENDAR, [user_id, provider, calendar, name])
    await feeds.disconnect_provider_feed(db, user_id, provider)
    background.after("calendar-sync", sync.switch_followup(db, user_id, provider, previous, snapshot))
    row = await maybe_one(db, repo.SELECT_CONNECTION, [user_id, provider])
    assert row is not None
    return connection_row(provider, row)


async def disconnect(db: Db, user_id: str, provider: Provider) -> ConnectionRow:
    config.require_available(provider)
    target = await maybe_one(db, sync_repo.SELECT_TARGET, [user_id, provider])
    if target is None:
        return connection_row(provider, None)
    if target["calendarRef"] and not sync.removal_ref(target["cursor"]):
        snapshot = await sync.snapshot_ids(db, user_id, provider)
        await db.query(sync_repo.MARK_REMOVE, [user_id, provider, sync.pending_removal(target["calendarRef"], snapshot)])
    await db.query(repo.SET_STATE, [user_id, provider, "not_connected"])
    if target["calendarRef"]:
        background.after("calendar-sync", sync.removal_followup(db, user_id, provider, target["calendarRef"]))
    else:
        found = await maybe_one(db, repo.SELECT_TOKENS, [user_id, provider])
        if found is not None:
            await oauth.revoke_saved(provider, found["accessToken"], found["refreshToken"])
        await db.query(repo.DELETE_CONNECTION, [user_id, provider])
    return connection_row(provider, None)
