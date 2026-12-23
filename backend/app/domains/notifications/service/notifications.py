from __future__ import annotations

from typing import TYPE_CHECKING, TypedDict

from app.core.clock import Instant
from app.core.db import Db, maybe_one
from app.domains.notifications.repo import notifications as repo

if TYPE_CHECKING:
    from app.core.paging import PageRequest


class Notification(TypedDict):
    id: str
    kind: str
    title: str
    body: str
    link: str | None
    readAt: Instant | None
    createdAt: Instant


class NotificationList(TypedDict):
    items: list[Notification]
    nextCursor: str | None
    unread: int


async def list_notifications(db: Db, user_id: str, limit: int, page: PageRequest | None = None) -> NotificationList:
    rows = await db.query(repo.LIST, [user_id, limit + 1])
    items: list[Notification] = [
        {
            "id": row["id"],
            "kind": row["kind"],
            "title": row["title"],
            "body": row["body"],
            "link": row["link"],
            "readAt": row["readAt"],
            "createdAt": row["createdAt"],
        }
        for row in rows
    ]
    part, cursor = page.cut(items, lambda note: note["id"]) if page else (items[:limit], None)
    unread = await maybe_one(db, repo.UNREAD, [user_id])
    return {"items": part, "nextCursor": cursor, "unread": unread["n"] if unread else 0}


async def mark_read(db: Db, user_id: str) -> None:
    await db.query(repo.MARK_READ, [user_id])
