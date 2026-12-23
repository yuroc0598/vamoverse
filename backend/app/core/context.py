from __future__ import annotations

from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Literal

from app.core.db import Db

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor


@dataclass(frozen=True)
class Context:
    db: Db
    actor: Actor | None
    ip: str | None = None
    request_id: str = "server"
    token: str | None = None
    client: Literal["app", "web"] | None = None
    user_agent: str | None = None
    session_id: str | None = None
    action_id: str | None = None
    app_version: str | None = None
    auth_kind: Literal["web", "app"] | None = None
    auth_via: Literal["cookie", "bearer"] | None = None
    auth_session_key: str | None = None

    @property
    def me(self) -> Actor:
        if self.actor is None:
            raise RuntimeError("This command needs a signed-in person")
        return self.actor

    @property
    def user_id(self) -> str:
        return self.me["userId"]

    @property
    def provider_id(self) -> str:
        provider_id = self.me["providerId"]
        if provider_id is None:
            raise RuntimeError("This command needs a coaching profile")
        return provider_id

    def acting_as(self, actor: Actor | None) -> Context:
        return replace(self, actor=actor)
