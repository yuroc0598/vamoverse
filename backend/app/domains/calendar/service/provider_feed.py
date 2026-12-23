import hashlib
import re
from typing import Literal
from urllib.parse import urlsplit

from app.core import settings
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.domains.calendar.repo import provider_feed as repo
from app.domains.calendar.service.feed import limit_feed_request
from app.domains.calendar.types import ConnectedFeed, DisconnectedFeed, FeedResolution, ProviderFeeds

feed_providers: tuple[Literal["google", "outlook"], ...] = (
    "google",
    "outlook",
)

_FILENAME_RE = re.compile(r"\A[0-9a-f]{64}\.ics\Z")


def ready_state(first_served_at: object) -> Literal["subscribed", "link_ready"]:
    return "subscribed" if first_served_at else "link_ready"


async def provider_feed_status(db: Db, user_id: str) -> ProviderFeeds:
    rows = await db.query(repo.FEED_STATUS, [user_id])
    by_provider = {r["provider"]: r for r in rows}
    return {
        "feeds": [
            {"provider": provider, "state": ready_state(by_provider[provider]["firstServedAt"]) if provider in by_provider else "disconnected"}
            for provider in feed_providers
        ]
    }


async def connect_provider_feed(user_id: str, provider: Literal["google", "outlook"]) -> ConnectedFeed:
    origin = urlsplit(settings.app_url())
    loopback = {"localhost", "127.0.0.1", "[::1]"}
    if origin.scheme != "https" and not (origin.scheme == "http" and not settings.is_production() and origin.hostname in loopback):
        raise fail.unavailable("Calendar links are unavailable.")
    if origin.username or origin.password:
        raise fail.unavailable("Calendar links are unavailable.")
    async with tx() as t:
        owner = await maybe_one(t, repo.FIND_OWNER, [user_id])
        if not owner:
            raise fail.unauthorized()
        row = (await t.query(repo.UPSERT_FEED, [user_id, provider]))[0]
    https_url = f"{settings.app_url()}/api/calendar/provider/{row['token']}.ics"
    return {"provider": provider, "state": ready_state(row["firstServedAt"]), "httpsUrl": https_url}


async def disconnect_provider_feed(db: Db, user_id: str, provider: Literal["google", "outlook"]) -> DisconnectedFeed:
    await db.query(repo.DELETE_FEED, [user_id, provider])
    return {"provider": provider, "state": "disconnected"}


async def resolve_provider_feed_request(db: Db, filename: str, ip: str | None) -> FeedResolution:
    digest: bytes | None = None
    if len(filename) == 68 and _FILENAME_RE.search(filename):
        digest = hashlib.sha256(bytes.fromhex(filename[:64])).digest()
    row = await maybe_one(db, repo.FIND_BY_HASH, [digest]) if digest else None
    resolved = await limit_feed_request(db, row["userId"] if row else None, ip)
    if resolved["status"] != "ok":
        return resolved
    return {**resolved, "hash": digest}


async def mark_provider_feed_served(db: Db, digest: bytes, user_id: str) -> bool:
    return len(await db.query(repo.MARK_SERVED, [digest, user_id])) > 0
