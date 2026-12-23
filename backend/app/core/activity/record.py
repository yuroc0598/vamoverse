from typing import Any

from app.core import clock
from app.core.activity.config import activity_retention_days, activity_sink
from app.core.activity.events import command_event
from app.core.activity.sink import drop_pending_activity, enqueue_activity, pending_activity, settle_activity
from app.core.db import Db
from app.core.errors import AppError
from app.core.log import logger, on_logged
from app.shared.activity import clean_props, is_event_name

FORGETS = frozenset({"account.delete", "family.removeJunior"})

PRUNE_ACTIVITY = "WITH gone AS (DELETE FROM activity_log WHERE ts < now() - make_interval(days => $1) RETURNING 1) SELECT count(*)::int AS n FROM gone"
WHO_KIDS = "SELECT id FROM players WHERE guardian_user_id = $1"
FORGET_DELETE = """DELETE FROM activity_log
      WHERE ($1::text IS NOT NULL AND (user_id = $1 OR session_id = ANY($3::text[])
               OR session_id IN (SELECT session_id FROM activity_log WHERE user_id = $1 AND session_id IS NOT NULL)))
         OR (jsonb_typeof(props->'subjects') = 'array' AND props->'subjects' ?| $2::text[])"""


def _source_of(trace: Any) -> str:
    client = trace.client if hasattr(trace, "client") else trace.get("client")
    if client == "app":
        return "ios"
    if client == "web":
        return "web"
    return "server"


def _trace_value(trace: Any, name: str) -> Any:
    return getattr(trace, name) if hasattr(trace, name) else trace.get(name)


def _base(trace: Any) -> dict[str, Any]:
    actor = _trace_value(trace, "actor")
    return {
        "source": _source_of(trace),
        "userId": actor.get("userId") if isinstance(actor, dict) else getattr(actor, "userId", None),
        "sessionId": _trace_value(trace, "session_id"),
        "requestId": _trace_value(trace, "request_id"),
        "appVersion": _trace_value(trace, "app_version"),
    }


def record_command_ok(name: str, trace: Any, ms: float, data: Any, result: Any) -> None:
    if activity_sink() == "off":
        return
    forget = name == "account.delete"
    who = {"userId": None, "sessionId": None} if forget else {}
    ts = clock.now()
    action_id = _trace_value(trace, "action_id")
    enqueue_activity(
        {
            "ts": ts,
            **_base(trace),
            **who,
            "kind": "command",
            "name": name,
            "ok": True,
            "durationMs": ms,
            "props": {"action": action_id} if action_id and not forget else {},
        }
    )
    event = command_event(name, data, result)
    if event is not None:
        enqueue_activity({"ts": ts, **_base(trace), **who, "kind": "event", "name": event["name"], "ok": True, "props": event["props"] if not forget else {}})


def _refused(error: Exception, trace: Any) -> dict[str, Any]:
    app = error if isinstance(error, AppError) else None
    details = app.details or {} if app else {}
    props = {"reason": details.get("reason"), "field": details.get("field"), "status": app.status if app else 500, "action": _trace_value(trace, "action_id")}
    return {"ok": False, "code": app.code if app else "internal", "props": clean_props(props, trusted_keys=True)}


def record_request(name: str, trace: Any, ms: float, *, error: Exception | None = None, event: dict[str, Any] | None = None) -> None:
    if activity_sink() == "off":
        return
    row = {"ts": clock.now(), **_base(trace)}
    action_id = _trace_value(trace, "action_id")
    outcome = _refused(error, trace) if error else {"ok": True, "props": {"action": action_id} if action_id else {}}
    enqueue_activity({**row, "kind": "command", "name": name, "durationMs": ms, **outcome})
    if event:
        enqueue_activity({**row, "kind": "event", "name": event["name"], "ok": True, "props": event["props"]})


def record_command_failed(name: str, trace: Any, ms: float, error: Any) -> None:
    if activity_sink() == "off":
        return
    enqueue_activity(
        {"ts": clock.now(), **_base(trace), "kind": "command", "name": name if is_event_name(name) else "unknown", "durationMs": ms, **_refused(error, trace)}
    )


def record_event(row: dict[str, Any]) -> None:
    if activity_sink() == "off":
        return
    kind = row.get("kind", "event")
    props = row.get("props") or {}
    rest = {k: v for k, v in row.items() if k not in ("kind", "props")}
    enqueue_activity({"ts": clock.now(), "kind": kind, **rest, "props": clean_props(props, trusted_keys=True)})


async def _who_to_forget(db: Db, name: str, actor: Any, body: Any) -> dict[str, Any] | None:
    if name not in FORGETS or not actor:
        return None
    if name == "family.removeJunior":
        player_id = body.get("playerId") if isinstance(body, dict) else None
        return {"userId": None, "playerIds": [player_id]} if isinstance(player_id, str) else None
    user_id = actor.get("userId") if isinstance(actor, dict) else getattr(actor, "userId", None)
    player_id = actor.get("playerId") if isinstance(actor, dict) else getattr(actor, "playerId", None)
    kids = await db.query(WHO_KIDS, [user_id])
    return {"userId": user_id, "playerIds": [player_id, *(k["id"] for k in kids)]}


def _mentions(props: Any, ids: set[str]) -> bool:
    subjects = props.get("subjects") if isinstance(props, dict) else None
    return isinstance(subjects, list) and any(isinstance(s, str) and s in ids for s in subjects)


async def _forget_activity(db: Db, who: dict[str, Any]) -> None:
    ids = list(dict.fromkeys(([who["userId"]] if who["userId"] else []) + list(who["playerIds"])))
    owned: set[str] = set(ids)
    user_id = who["userId"]
    sessions: set[str] = set()
    for row in pending_activity():
        session_id = row.get("sessionId")
        if user_id is not None and row.get("userId") == user_id and isinstance(session_id, str) and session_id:
            sessions.add(session_id)
    drop_pending_activity(
        lambda row: (
            (user_id is not None and row.get("userId") == user_id)
            or _mentions(row.get("props"), owned)
            or (bool(row.get("sessionId")) and row.get("sessionId") in sessions)
        )
    )
    await settle_activity()
    await db.query(FORGET_DELETE, [user_id, ids, sorted(sessions)])


async def safely_who_to_forget(db: Db, name: str, actor: Any, body: Any) -> dict[str, Any] | None:
    try:
        return await _who_to_forget(db, name, actor, body)
    except Exception as error:
        logger.warn("activity.forget_lookup_failed", {"name": name, "error": error})
        return None


async def safely_forget(db: Db, who: dict[str, Any]) -> None:
    try:
        await _forget_activity(db, who)
    except Exception as error:
        logger.warn("activity.forget_failed", {"error": error})


async def prune_activity(db: Db) -> int:
    rows = await db.query(PRUNE_ACTIVITY, [activity_retention_days()])
    return rows[0]["n"] if rows else 0


def _on_logged(level: str, event: str) -> None:
    if event.startswith("activity.") or not is_event_name(event):
        return
    record_event({"source": "server", "kind": "error", "name": event, "code": level, "ok": False})


on_logged("activity", _on_logged)
