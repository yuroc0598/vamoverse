import re
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

from app.core import clock
from app.core import text as textlib
from app.core.db import Db, maybe_one

FIND_USER_BY_NAME = "SELECT id FROM users WHERE username = lower($1)"
FIND_USER_BY_PHONE = "SELECT id FROM users WHERE phone = $1"
LOAD_TIMELINE = (
    """SELECT ts, source, kind, name, user_id AS "userId", session_id AS "sessionId", request_id AS "requestId", screen,"""
    """ duration_ms AS "durationMs", ok, code, props
       FROM activity_log
      WHERE ts >= $1
        AND (($2::text IS NOT NULL AND (user_id = $2 OR session_id IN
              (SELECT session_id FROM activity_log WHERE user_id = $2 AND ts >= $1 AND session_id IS NOT NULL)))
          OR ($3::text IS NOT NULL AND session_id = $3))
      ORDER BY ts, id
      LIMIT $4"""
)

LABEL = {"server": "srv", "job": "job", "stripe": "stripe", "dev": "dev", "web": "web", "ios": "ios"}

SINCE_PATTERN = re.compile(r"(\d+)\s*(m|h|d)\Z", re.ASCII)
SINCE_MS = {"m": 60_000, "h": 3_600_000, "d": 86_400_000}


def _display(value: Any) -> str:
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, float):
        return str(int(value)) if value.is_integer() and abs(value) < 1e21 else repr(value)
    return str(value)


async def find_user_id(db: Db, who: str) -> str | None:
    key = textlib.trim(who)
    if key.startswith("usr_"):
        return key
    if key.startswith("@"):
        row = await maybe_one(db, FIND_USER_BY_NAME, [key[1:]])
        return row["id"] if row else None
    digits = re.sub(r"[^\d+]", "", key)
    phone = digits if digits.startswith("+") else f"+1{digits}" if len(digits) == 10 else f"+{digits}"
    row = await maybe_one(db, FIND_USER_BY_PHONE, [phone])
    return row["id"] if row else None


async def load_timeline(db: Db, since_ms: int, limit: int = 2000, *, user_id: str | None = None, session_id: str | None = None) -> list[dict[str, Any]]:
    since = clock.from_ms(clock.ms(clock.now()) - since_ms)
    return await db.query(LOAD_TIMELINE, [since, user_id, session_id, limit])


def _clock(ts: datetime, time_zone: str | None = None) -> str:
    at = ts if ts.tzinfo is not None else ts.replace(tzinfo=UTC)
    if time_zone:
        at = at.astimezone(ZoneInfo(time_zone))
    return f"{at:%H:%M:%S}.{at.microsecond // 1000:03d}"


def _seconds(ms: int) -> str:
    return f"{ms} ms" if ms < 1000 else f"{ms / 1000:.1f} s"


def _prop_text(props: dict[str, Any], skip: list[str]) -> str:
    parts = []
    for key in sorted(props, key=textlib.sort_key):
        if key in skip:
            continue
        value = props[key]
        if isinstance(value, list):
            parts.append(f"{key}={','.join(_display(v) for v in value)}")
        elif value is True:
            parts.append(key)
        elif value is False:
            parts.append(f"no {key}")
        else:
            parts.append(f"{key}={_display(value)}")
    return "  ".join(parts)


def _format_row(row: dict[str, Any], time_zone: str | None = None, taps: dict[str, str] | None = None) -> str:
    server = row["kind"] in ("command", "event")
    raw_source: Any = row["source"]
    if server and raw_source in ("ios", "web"):
        source = "srv"
    else:
        mapped = LABEL.get(raw_source)
        source = mapped if isinstance(mapped, str) else raw_source
    screen = row.get("screen")
    title: str = screen if row["kind"] == "screen" and screen is not None else row["name"]
    cells = [_clock(row["ts"], time_zone), source.ljust(6), row["kind"].ljust(8), title.ljust(22 if row["kind"] == "command" else 0)]
    props = row.get("props") or {}
    if row["kind"] == "command":
        if row.get("ok"):
            cells.append("ok")
        else:
            failed = f"failed {row.get('code') or ''}"
            if props.get("reason"):
                failed += f" ({props.get('reason')})"
            if props.get("field"):
                failed += f" field={props.get('field')}"
            cells.append(failed)
        if row.get("durationMs") is not None:
            cells.append(_seconds(row["durationMs"]))
        if server and row["source"] != "server":
            cells.append(f"from {row['source']}")
        if isinstance(props.get("action"), str) and taps and props["action"] in taps:
            cells.append(f"after tap {taps[props['action']]}")
        if row.get("requestId"):
            cells.append(f"req {row['requestId'][:8]}")
        return "  ".join(cells).rstrip()
    if row.get("screen") and row["kind"] != "screen":
        cells.append(f"on {row['screen']}")
    text = _prop_text(props, ["action", "reason", "field", "status"])
    if text:
        cells.append(text)
    if row.get("code"):
        cells.append(f"failed {row['code']}" if row.get("ok") is False else row["code"])
    if row.get("durationMs") is not None:
        cells.append(f"({_seconds(row['durationMs'])} on the screen before)" if row["kind"] == "screen" else _seconds(row["durationMs"]))
    return "  ".join(c for c in cells if c).rstrip()


def format_timeline(rows: list[dict[str, Any]], *, time_zone: str | None = None) -> str:
    if not rows:
        return "Nothing logged for that person in that time."
    taps = {row["requestId"]: row["name"] for row in rows if row["kind"] == "tap" and row.get("requestId")}
    return "\n".join(_format_row(row, time_zone, taps) for row in rows)


def parse_since(text: str) -> int:
    m = SINCE_PATTERN.match(textlib.trim(text))
    if not m:
        raise ValueError("Use --since like 30m, 2h or 3d.")
    return int(m.group(1)) * SINCE_MS[m.group(2)]
