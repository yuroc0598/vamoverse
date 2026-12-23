import re
from typing import Any

from fastapi import Request

from app.core import background
from app.core.activity.config import activity_flush_mode, activity_sink
from app.core.activity.sink import flush_activity
from app.shared.activity import is_uuid

APP_VERSION = re.compile(r"[A-Za-z0-9 ._()/-]{1,40}")


def activity_trace(request: Request) -> dict[str, Any]:
    session, action, app = (request.headers.get(name) for name in ("x-vamo-session", "x-vamo-action", "x-vamo-app"))
    return {
        "session_id": session.lower() if session and is_uuid(session) else None,
        "action_id": action.lower() if action and is_uuid(action) else None,
        "app_version": app if app and APP_VERSION.fullmatch(app) else None,
    }


def after_activity() -> None:
    if activity_sink() != "off" and activity_flush_mode() == "per-request":
        background.after("activity", flush_activity())
