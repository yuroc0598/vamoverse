from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from app.core.db import Db, maybe_one
from app.domains.accounts.repo import tabs as repo
from app.domains.todo.service.todo_thread import chat_badge_of
from app.shared.wording import ME_TABS_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, AppLayout, ChatBadge, IconCounts, MeTab, ProviderFlags

_PATHS = {"calendar": "/calendar", "chat": "/messages", "find": "/find", "me": "/me"}


async def icon_counts(db: Db, actor: Actor, at: datetime | None = None) -> IconCounts:
    badge = await chat_badge_of(db, actor, at)
    return {"todo": badge["todo"], "chat": badge["unread"], "total": badge["total"]}


async def app_layout(db: Db, actor: Actor, at: datetime | None = None) -> AppLayout:
    provider: ProviderFlags | None = await maybe_one(db, repo.PROVIDER_FLAGS, [actor["providerId"]]) if actor["providerId"] else None
    badge = await chat_badge_of(db, actor, at)
    chat_badge: ChatBadge = {"unread": badge["unread"], "todo": badge["todo"], "total": badge["total"]}
    keys = ("calendar", "chat", "find", "me")
    tabs: list[MeTab] = [
        {"key": key, "label": ME_TABS_COPY[key], "path": _PATHS[key], "badge": chat_badge["total"] if key == "chat" and chat_badge["total"] else None}
        for key in keys
    ]
    if provider and provider["coaching"]:
        add: list[MeTab] = [
            {"key": "lesson", "label": ME_TABS_COPY["lesson"], "path": "/offerings/new"},
            {"key": "camp", "label": ME_TABS_COPY["camp"], "path": "/events/new"},
        ]
    elif provider and provider["hitting"]:
        add = [{"key": "lesson", "label": ME_TABS_COPY["lesson"], "path": "/offerings/new?kind=hitting"}]
    else:
        add = []
    return {"tabs": tabs, "add": add, "iconCount": chat_badge["total"], "chatBadge": chat_badge}
