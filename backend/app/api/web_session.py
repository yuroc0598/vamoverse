from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from fastapi import Request, Response

from app.core import clock, settings

if TYPE_CHECKING:
    from app.domains.accounts.types import AuthSession

WEB_SECONDS = 30 * 24 * 60 * 60
SESSION_COMMANDS = frozenset({"auth.verifyCode", "auth.verifyIntentCode", "auth.completeSignUp", "auth.completeReset", "auth.signIn", "auth.refresh"})


def web_cookie_name() -> str:
    return "__Host-vamo_session" if settings.is_production() else "vamo_session"


def is_browser(request: Request) -> bool:
    return bool(request.headers.get("origin"))


def session_of(name: str, result: Any) -> dict[str, Any] | None:
    return result.get("session") if name in SESSION_COMMANDS and isinstance(result, dict) else None


def _set(response: Response, value: str, max_age: int) -> None:
    response.set_cookie(web_cookie_name(), value, max_age=max_age, path="/", secure=settings.is_production(), httponly=True, samesite="lax")


def keep_web_session(response: Response, session: AuthSession | dict[str, Any]) -> None:
    left = datetime.fromisoformat(session["expiresAt"]) - clock.now()
    _set(response, session["token"], max(0, int(left.total_seconds())))


def drop_web_session(response: Response) -> None:
    _set(response, "", 0)
