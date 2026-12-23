from collections.abc import Mapping
from typing import Any

from app.core import settings
from app.core.db import Db
from app.core.ids import new_id
from app.domains.notifications.repo import outbox as repo


async def enqueue(db: Db, n: Mapping[str, Any]) -> None:
    if settings.raw("VAMO_SEED_SILENT") == "1":
        return
    await db.query(
        repo.ENQUEUE,
        [
            new_id("ntf"),
            n["userId"],
            n["kind"],
            n["title"],
            n["body"],
            n.get("link"),
            n.get("dedupeKey"),
            "skipped" if n.get("email") is False else "pending",
            "skipped" if n.get("sms") is False else "pending",
            "skipped" if n.get("push") is False else "pending",
        ],
    )
