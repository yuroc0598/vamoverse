import asyncio
import contextlib
import hashlib
import hmac
import json
import sys
import threading
from pathlib import Path
from typing import Any

import httpx

from app.core import clock
from app.core import json as codec
from app.core.activity.config import activity_env, activity_file, activity_flush_mode, activity_otlp, activity_sink
from app.core.db import db
from app.core.numbers import round_half_up
from app.shared.activity import is_id

BATCH_MS = 1000
BATCH_ROWS = 200
COLUMNS = ["ts", "env", "source", "kind", "name", "user_id", "session_id", "request_id", "screen", "duration_ms", "ok", "code", "app_version", "props"]

PERSON_PREFIXES = ("usr_", "ply_")

_rows: list[dict[str, Any]] = []
_timer: Any = None
_loop: Any = None
_flushing: Any = None
_tasks: set[Any] = set()


def _subjects_of(props: Any) -> list[str]:
    found: dict[str, None] = {}
    if not isinstance(props, dict):
        return []
    for value in props.values():
        for v in value if isinstance(value, list) else [value]:
            if isinstance(v, str) and v[:4] in PERSON_PREFIXES and is_id(v) and v not in found:
                found[v] = None
    return list(found)


def enqueue_activity(row: dict[str, Any]) -> None:
    if activity_sink() == "off":
        return
    props = row.get("props")
    subjects = _subjects_of(props)
    if subjects and isinstance(props, dict):
        row = {**row, "props": {**props, "subjects": subjects}}
    _rows.append(row)
    if len(_rows) >= BATCH_ROWS:
        _trigger_flush()
    elif _timer is None and activity_flush_mode() == "batch":
        _arm_timer()


def _arm_timer() -> None:
    global _timer, _loop
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        timer = threading.Timer(BATCH_MS / 1000, _flush_from_thread)
        timer.daemon = True
        _timer = timer
        timer.start()
        return
    _loop = loop
    handle = loop.call_later(BATCH_MS / 1000, _flush_from_loop, loop)
    _timer = handle


def _clear_timer() -> None:
    global _timer
    timer, _timer = _timer, None
    if timer is None:
        return
    with contextlib.suppress(Exception):
        timer.cancel()


def _launch(loop: Any, coro: Any) -> None:
    task = loop.create_task(coro)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


def _trigger_flush() -> None:
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        _flush_from_thread()
        return
    _launch(loop, flush_activity())


def _flush_from_loop(loop: Any) -> None:
    global _timer
    _timer = None
    _launch(loop, flush_activity())


def _flush_from_thread() -> None:
    global _timer, _loop
    _timer = None
    loop = _loop
    if loop is not None:
        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(_flush_from_loop, loop)
            return
    with contextlib.suppress(RuntimeError):
        asyncio.run(flush_activity())


def pending_activity() -> list[dict[str, Any]]:
    return _rows


def drop_pending_activity(match: Any) -> None:
    global _rows
    _rows = [row for row in _rows if not match(row)]


async def settle_activity() -> None:
    current: Any = None
    with contextlib.suppress(RuntimeError):
        current = asyncio.current_task()
    previous = _flushing
    if previous is not None and previous is not current:
        try:
            await asyncio.wait_for(asyncio.shield(previous), None)
        except (asyncio.CancelledError, RuntimeError):
            pass
        except Exception:
            pass


async def flush_activity() -> None:
    global _rows, _flushing
    _clear_timer()
    rows = _rows
    _rows = []
    previous = _flushing
    try:
        current = asyncio.current_task()
    except RuntimeError:
        current = None
    _flushing = current
    try:
        if previous is not None and previous is not current:
            try:
                await asyncio.wait_for(asyncio.shield(previous), None)
            except (asyncio.CancelledError, RuntimeError):
                pass
            except Exception:
                pass
        if rows:
            try:
                await _write(rows)
            except Exception as error:
                print(
                    codec.text(
                        {"level": "warn", "event": "activity.flush_failed", "ts": clock.iso(clock.now()), "context": {"rows": len(rows), "error": str(error)}}
                    ),
                    file=sys.stderr,
                    flush=True,
                )
    finally:
        if _flushing is current:
            _flushing = None


async def _write(rows: list[dict[str, Any]]) -> None:
    sink = activity_sink()
    if sink == "table":
        await _write_table(rows)
    elif sink == "file":
        await _write_file(rows)
    elif sink == "otlp":
        await _write_otlp(rows)


def _values(row: dict[str, Any], env: str) -> list[Any]:
    duration = row.get("durationMs")
    return [
        row["ts"],
        env,
        row["source"],
        row["kind"],
        row["name"][:80],
        row.get("userId"),
        row.get("sessionId"),
        row.get("requestId"),
        row.get("screen"),
        None if duration is None else max(0, round_half_up(duration)),
        row.get("ok"),
        row.get("code"),
        row.get("appVersion"),
        codec.text(row.get("props") or {}),
    ]


async def _write_table(rows: list[dict[str, Any]]) -> None:
    env = activity_env()
    params: list[Any] = []
    tuples = []
    for row in rows:
        start = len(params)
        params.extend(_values(row, env))
        tuples.append(f"({', '.join(f'${start + i + 1}' for i in range(len(COLUMNS)))})")
    await db.query(f"INSERT INTO activity_log ({', '.join(COLUMNS)}) VALUES {', '.join(tuples)}", params)


def _plain(row: dict[str, Any], env: str) -> dict[str, Any]:
    cells = _values(row, env)
    out = dict(zip(COLUMNS, cells, strict=True))
    out["ts"] = clock.iso(row["ts"])
    out["props"] = row.get("props") or {}
    return out


async def _write_file(rows: list[dict[str, Any]]) -> None:
    file = Path(activity_file())
    if not file.is_absolute():
        file = Path.cwd() / file
    file.parent.mkdir(parents=True, exist_ok=True)
    env = activity_env()
    with file.open("a", encoding="utf-8") as handle:
        handle.write("".join(json.dumps(_plain(row, env), ensure_ascii=False) + "\n" for row in rows))


def hash_id(value: str, salt: str) -> str:
    return f"{value[:3]}_{hmac.new(salt.encode(), value.encode(), hashlib.sha256).hexdigest()[:24]}"


def _hashed(value: Any, salt: str) -> Any:
    if isinstance(value, list):
        return [hash_id(v, salt) if is_id(v) else v for v in value]
    return hash_id(value, salt) if is_id(value) else value


def _otlp_value(value: Any) -> dict[str, Any]:
    if isinstance(value, list):
        return {"arrayValue": {"values": [_otlp_value(v) for v in value]}}
    if isinstance(value, bool):
        return {"boolValue": value}
    if isinstance(value, (int, float)):
        return {"doubleValue": value}
    return {"stringValue": value}


def otlp_body(rows: list[dict[str, Any]], salt: str, env: str) -> dict[str, Any]:
    records = []
    for row in rows:
        fields: dict[str, Any] = {
            "source": row.get("source"),
            "kind": row.get("kind"),
            "user_id": hash_id(row["userId"], salt) if row.get("userId") else None,
            "session_id": row.get("sessionId"),
            "request_id": row.get("requestId"),
            "screen": row.get("screen"),
            "duration_ms": row.get("durationMs"),
            "ok": row.get("ok"),
            "code": row.get("code"),
            "app_version": row.get("appVersion"),
        }
        for key, value in (row.get("props") or {}).items():
            fields[f"props.{key}"] = _hashed(value, salt)
        records.append(
            {
                "timeUnixNano": str(clock.ms(row["ts"]) * 1_000_000),
                "severityText": "WARN" if row.get("kind") in ("error", "crash") or row.get("ok") is False else "INFO",
                "body": {"stringValue": row["name"]},
                "attributes": [{"key": key, "value": _otlp_value(value)} for key, value in fields.items() if value is not None],
            }
        )
    return {
        "resourceLogs": [
            {
                "resource": {
                    "attributes": [
                        {"key": "service.name", "value": {"stringValue": "vamoverse"}},
                        {"key": "deployment.environment", "value": {"stringValue": env}},
                    ]
                },
                "scopeLogs": [{"scope": {"name": "vamoverse.activity"}, "logRecords": records}],
            }
        ]
    }


async def _write_otlp(rows: list[dict[str, Any]]) -> None:
    otlp = activity_otlp()
    if not otlp:
        raise RuntimeError("LOG_SINK=otlp needs LOG_ENDPOINT and LOG_ID_SALT")
    assert isinstance(otlp["endpoint"], str) and isinstance(otlp["salt"], str)
    raw_headers = otlp.get("headers")
    headers: dict[str, str] = {str(key): str(value) for key, value in raw_headers.items()} if isinstance(raw_headers, dict) else {}
    async with httpx.AsyncClient() as client:
        response = await client.post(
            str(otlp["endpoint"]),
            headers={"Content-Type": "application/json", **headers},
            content=codec.dumps(otlp_body(rows, str(otlp["salt"]), activity_env())),
        )
    if response.status_code < 200 or response.status_code >= 300:
        raise RuntimeError(f"OTLP endpoint answered {response.status_code}")
