import datetime
import json
from typing import Any

import pytest

from app.core import db
from app.core.activity.record import prune_activity
from app.core.activity.timeline import find_user_id, format_timeline, load_timeline, parse_since
from tests import world


async def _add(row: dict[str, Any]) -> None:
    await db.db.query(
        "INSERT INTO activity_log (ts, env, source, kind, name, user_id, session_id, request_id, screen, duration_ms, ok, code, props)"
        " VALUES ($1, 'test', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
        [
            row.get("ts") or datetime.datetime.fromisoformat(world.in_days(0)).replace(tzinfo=datetime.UTC),
            row["source"],
            row["kind"],
            row["name"],
            row.get("user"),
            row.get("session"),
            row.get("req"),
            row.get("screen"),
            row.get("ms"),
            row.get("ok"),
            row.get("code"),
            json.dumps(row.get("props") or {}),
        ],
    )


async def test_prune_deletes_rows_older_than_retention_days(database: db.Db, monkeypatch) -> None:
    monkeypatch.delenv("LOG_RETENTION_DAYS", raising=False)
    old = world.now_utc() - datetime.timedelta(days=31)
    recent = world.now_utc() - datetime.timedelta(days=29)
    await _add({"ts": old, "source": "web", "kind": "tap", "name": "old.tap"})
    await _add({"ts": recent, "source": "web", "kind": "tap", "name": "recent.tap"})
    assert await prune_activity(db.db) == 1
    monkeypatch.setenv("LOG_RETENTION_DAYS", "7")
    assert await prune_activity(db.db) == 1
    assert await db.db.query("SELECT 1 FROM activity_log") == []


async def test_timeline_finds_a_person_and_prints_everything_in_order(database: db.Db) -> None:
    maya = await world.player("Maya Chen")
    [contact] = await db.db.query("SELECT phone, username FROM users WHERE id = $1", [maya["userId"]])
    assert await find_user_id(db.db, contact["phone"]) == maya["userId"]
    assert await find_user_id(db.db, f"@{contact['username']}") == maya["userId"]
    assert await find_user_id(db.db, maya["userId"]) == maya["userId"]
    session = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    tap = "11111111-2222-3333-4444-555555555555"
    req = "66666666-7777-8888-9999-000000000000"
    base = datetime.datetime(2026, 12, 2, 18, 2, 0, tzinfo=datetime.UTC)

    def at(s: int) -> datetime.datetime:
        return base + datetime.timedelta(seconds=s)

    await _add({"ts": at(1), "source": "ios", "kind": "screen", "name": "screen", "screen": "signIn", "session": session})
    await _add({"ts": at(3), "source": "ios", "kind": "screen", "name": "screen", "screen": "find", "session": session, "user": maya["userId"], "ms": 1600})
    await _add(
        {"ts": at(7), "source": "ios", "kind": "tap", "name": "booking.payCard", "screen": "booking", "session": session, "user": maya["userId"], "req": tap}
    )
    await _add(
        {
            "ts": at(8),
            "source": "ios",
            "kind": "command",
            "name": "bookings.create",
            "session": session,
            "user": maya["userId"],
            "req": req,
            "ms": 212,
            "ok": True,
            "props": {"action": tap},
        }
    )
    await _add(
        {
            "ts": at(8),
            "source": "ios",
            "kind": "event",
            "name": "booking.created",
            "session": session,
            "user": maya["userId"],
            "req": req,
            "ok": True,
            "props": {"bookingId": "bkg_77", "method": "card"},
        }
    )
    await _add(
        {
            "ts": at(9),
            "source": "ios",
            "kind": "command",
            "name": "bookings.checkout",
            "session": session,
            "user": maya["userId"],
            "ms": 90,
            "ok": False,
            "code": "payment_required",
            "props": {"reason": "card_declined", "status": 402},
        }
    )
    await _add({"ts": at(10), "source": "web", "kind": "tap", "name": "someone.else", "session": "ffffffff-ffff-ffff-ffff-ffffffffffff"})
    rows = await load_timeline(db.db, parse_since("3650d"), user_id=maya["userId"])
    assert format_timeline(rows, time_zone="UTC").split("\n") == [
        "18:02:01.000  ios     screen    signIn",
        "18:02:03.000  ios     screen    find  (1.6 s on the screen before)",
        "18:02:07.000  ios     tap       booking.payCard  on booking",
        f"18:02:08.000  srv     command   bookings.create         ok  212 ms  from ios  after tap booking.payCard  req {req[:8]}",
        "18:02:08.000  srv     event     booking.created  bookingId=bkg_77  method=card",
        "18:02:09.000  srv     command   bookings.checkout       failed payment_required (card_declined)  90 ms  from ios",
    ]
    assert format_timeline([], time_zone="UTC") == "Nothing logged for that person in that time."
    with pytest.raises(ValueError):
        parse_since("soon")
