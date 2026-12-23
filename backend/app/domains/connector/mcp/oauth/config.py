from __future__ import annotations

from typing import Any, Literal

from app.core import settings, text

OAUTH_BASE_PATH = "/api/oauth"

OAUTH_CONSENT_PATH = "/oauth/consent"

ASSISTANT_SCOPES = (
    "read",
    "write",
)


OAUTH_ALLOWED_SCOPES: Any = ["read", "write", "offline_access"]

OAUTH_TOKEN_PREFIX = "vamo_at_"

OAUTH_REFRESH_PREFIX = "vamo_rt_"

OAUTH_ACCESS_SECONDS = 60 * 60

OAUTH_REFRESH_SECONDS = 30 * 24 * 60 * 60

OAUTH_CODE_SECONDS = 10 * 60

OAUTH_LOGIN_SESSION_SECONDS = 60 * 60

DCR_REGISTER_WINDOW_SECONDS = 60

DCR_REGISTER_MAX = 5

TOKEN_WINDOW_SECONDS = 60

TOKEN_MAX = 30

AUTHORIZE_WINDOW_SECONDS = 60

AUTHORIZE_MAX = 30

REVOKE_WINDOW_SECONDS = 60

REVOKE_MAX = 30

INTROSPECT_WINDOW_SECONDS = 60

INTROSPECT_MAX = 100

USERINFO_WINDOW_SECONDS = 60

USERINFO_MAX = 60

ROTATION_REPLAY_SECONDS = 30


def oauth_issuer() -> str:
    return f"{settings.app_url()}{OAUTH_BASE_PATH}"


def mcp_resource_url() -> str:
    return f"{settings.app_url()}/api/mcp"


def is_assistant_scope(value: str) -> bool:
    return value in ASSISTANT_SCOPES


def normalize_scopes(raw: str | list[str] | None) -> list[Literal["read", "write"]]:
    items = raw if isinstance(raw, list) else text.split_words(raw or "")
    scopes: list[Literal["read", "write"]] = []
    for item in sorted({entry for entry in items if is_assistant_scope(entry)}):
        if item == "read":
            scopes.append("read")
        else:
            scopes.append("write")
    return scopes
