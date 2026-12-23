import re
from typing import Any

from fastapi import APIRouter, Request, Response

from app.api.http import error_reply, is_same_origin, reply, request_id, request_ip
from app.api.methods import MethodsRoute
from app.api.session import current_actor
from app.api.trace import after_activity
from app.core import clock
from app.core import json as codec
from app.core import text as textlib
from app.core.activity.config import activity_sink
from app.core.activity.sink import enqueue_activity
from app.core.db import db
from app.core.errors import fail
from app.core.ratelimit import enforce_rate_limit
from app.shared.activity import clean_props, is_event_name, is_screen_name, is_uuid

router = APIRouter(route_class=MethodsRoute)

MAX_BYTES = 64 * 1024
DAY_MS = 86_400_000
CODE = re.compile(r"[a-z][a-z0-9_]{0,39}\Z")
APP_VERSION = re.compile(r"[A-Za-z0-9 ._()/-]{1,40}\Z")
CLIENT_KINDS = ("screen", "tap", "submit", "search", "error", "crash")


def _is_int(value: Any) -> bool:
    if isinstance(value, bool):
        return False
    return isinstance(value, int) or (isinstance(value, float) and value.is_integer())


def _as_int(value: Any) -> int:
    return int(value)


def _valid_event(e: Any) -> dict[str, Any] | None:
    if not isinstance(e, dict):
        return None
    kind = e.get("kind")
    name = e.get("name")
    ts = e.get("ts")
    screen = e.get("screen")
    duration = e.get("durationMs")
    ok = e.get("ok")
    code = e.get("code")
    request = e.get("requestId")
    props = e.get("props")
    if kind not in CLIENT_KINDS:
        return None
    if not isinstance(name, str) or textlib.length(name) > 80:
        return None
    if ts is not None and not _is_int(ts):
        return None
    if screen is not None and (not isinstance(screen, str) or textlib.length(screen) > 41):
        return None
    if duration is not None and (not _is_int(duration) or not 0 <= _as_int(duration) <= DAY_MS):
        return None
    if ok is not None and not isinstance(ok, bool):
        return None
    if code is not None and (not isinstance(code, str) or textlib.length(code) > 40):
        return None
    if request is not None and (not isinstance(request, str) or textlib.length(request) > 36):
        return None
    if props is not None and not isinstance(props, dict):
        return None
    return {
        "kind": kind,
        "name": name,
        "ts": _as_int(ts) if ts is not None else None,
        "screen": screen,
        "durationMs": _as_int(duration) if duration is not None else None,
        "ok": ok,
        "code": code,
        "requestId": request,
        "props": props,
    }


def _valid_batch(body: Any) -> dict[str, Any] | None:
    if not isinstance(body, dict):
        return None
    source = body.get("source")
    session = body.get("sessionId")
    version = body.get("appVersion")
    events = body.get("events")
    if source not in ("web", "ios"):
        return None
    if not isinstance(session, str) or textlib.length(session) > 36 or not is_uuid(session):
        return None
    if version is not None and (not isinstance(version, str) or textlib.length(version) > 40):
        return None
    if not isinstance(events, list) or not 1 <= len(events) <= 50:
        return None
    parsed = [_valid_event(e) for e in events]
    if any(e is None for e in parsed):
        return None
    return {"source": source, "sessionId": session, "appVersion": version, "events": parsed}


@router.post("/api/log")
async def post_log(request: Request) -> Response:
    rid = request_id(request)
    try:
        if activity_sink() == "off":
            return reply({"error": {"code": "not_found", "message": "Not found."}}, 404)
        if not is_same_origin(request):
            raise fail.forbidden("Cross-site request blocked.")
        try:
            content_length = int(request.headers.get("content-length") or 0)
        except ValueError:
            content_length = 0
        if content_length > MAX_BYTES:
            raise fail.bad_request("Too much at once.")
        raw = await request.body()
        text = raw.decode("utf-8", "replace") if isinstance(raw, bytes) else str(raw)
        if textlib.length(text) > MAX_BYTES:
            raise fail.bad_request("Too much at once.")
        try:
            actor = await current_actor(request)
        except Exception:
            actor = None
        await enforce_rate_limit(db, f"log:{actor['userId'] if actor else request_ip(request) or 'anon'}", 120, 60)
        try:
            body = codec.loads(text)
        except ValueError as err:
            raise fail.bad_request("Request body must be JSON.") from err
        batch = _valid_batch(body)
        if batch is None:
            raise fail.bad_request("Not a valid batch.")
        now = clock.ms(clock.now())
        app_version = batch["appVersion"] if batch["appVersion"] and APP_VERSION.fullmatch(batch["appVersion"]) else None
        kept = 0
        for e in batch["events"]:
            if not is_event_name(e["name"]):
                continue
            enqueue_activity(
                {
                    "ts": clock.from_ms(e["ts"]) if e["ts"] and abs(now - e["ts"]) < DAY_MS else clock.from_ms(now),
                    "source": batch["source"],
                    "kind": e["kind"],
                    "name": e["name"],
                    "userId": actor["userId"] if actor else None,
                    "sessionId": batch["sessionId"].lower(),
                    "requestId": e["requestId"].lower() if e["requestId"] and is_uuid(e["requestId"]) else None,
                    "screen": e["screen"] if e["screen"] and is_screen_name(e["screen"]) else None,
                    "durationMs": e["durationMs"],
                    "ok": e["ok"],
                    "code": e["code"] if e["code"] and CODE.fullmatch(e["code"]) else None,
                    "appVersion": app_version,
                    "props": clean_props(e["props"], client=True),
                }
            )
            kept += 1
        after_activity()
        return reply({"data": {"kept": kept}})
    except Exception as error:
        return error_reply(error, rid, "activity.log_failed")
