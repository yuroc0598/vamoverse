from datetime import datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from tests import world
from tests.stories import people
from tests.stories.conftest import business_at
from tests.stories.test_series_moves import _join, _weekday

LA = ZoneInfo("America/Los_Angeles")


def _tuesday() -> str:
    for n in range(8, 15):
        if _weekday(n) == 2:
            return world.in_days(n)
    raise AssertionError("no Tuesday found")


def _pin_tuesday() -> str:
    day = _tuesday()
    pinned = datetime.fromisoformat(f"{day}T13:00:00").replace(tzinfo=LA)
    business_at(pinned.astimezone(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    return day


async def test_todays_lesson_stays_when_new_time_passed(api: httpx.AsyncClient, database: db.Db) -> None:
    tuesday = _pin_tuesday()
    teacher, thead = await people.coach()
    maya, _ = await people.player("Maya Chen")
    await _join(api, teacher, maya)
    created = await api.post(
        "/v1/coach/offerings",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": tuesday,
            "startTime": "18:00",
            "durationMinutes": 60,
            "repeatWeekdays": [2],
            "holidays": "keep",
            "forPlayerId": maya["playerId"],
        },
        timeout=120.0,
    )
    assert created.status_code in (200, 201), created.text[:300]
    oid = created.json()["offering"]["id"]
    moved = await api.post(f"/v1/coach/offerings/{oid}/move", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"startTime": "10:00"}, timeout=120.0)
    assert moved.status_code == 200, moved.text[:300]
    assert moved.json()["notice"].replace(" ", " ") == "Today’s lesson stays at 6:00 PM because 10:00 AM has already passed."
    times = await database.query(
        "SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS date,"
        " to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS time"
        " FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at",
        [oid],
    )
    assert times[0] == {"date": tuesday, "time": "18:00"}
    assert len(times) > 1
    assert all(t["time"] == "10:00" for t in times[1:])
    [maya_user] = await database.query("SELECT user_id AS id FROM players WHERE id = $1", [maya["playerId"]])
    told = await database.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'session.moved'", [maya_user["id"]])
    following = datetime.fromisoformat(tuesday) + timedelta(days=7)
    assert [t["title"] for t in told] == [
        f"Your Tuesday private lessons now start at 10 AM, from Tue, {following.strftime('%b')} {following.day}. Still waiting for you to confirm."
    ]


async def test_started_session_never_removed_and_attended_counts_booked(api: httpx.AsyncClient, database: db.Db) -> None:
    tuesday = _pin_tuesday()
    teacher, thead = await people.coach()
    made = await world.lesson(teacher, title="Clinic", capacity=6, startDate=tuesday, startTime="18:00")
    [ongoing] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [made["offering"]["id"]])
    pinned = datetime.fromisoformat(f"{tuesday}T13:00:00").replace(tzinfo=LA).astimezone(ZoneInfo("UTC"))
    await database.query(
        "UPDATE sessions SET starts_at = $2::timestamptz - interval '30 minutes', ends_at = $2::timestamptz + interval '90 minutes' WHERE id = $1",
        [ongoing["id"], pinned.strftime("%Y-%m-%dT%H:%M:%S.000Z")],
    )
    lesson = {
        "kind": "private",
        "title": "Squeeze-in",
        "capacity": 1,
        "priceCents": 0,
        "methods": [],
        "startDate": tuesday,
        "startTime": "13:20",
        "durationMinutes": 30,
    }
    refused = await api.post("/v1/coach/offerings", headers={**thead, "Idempotency-Key": uuid4().hex}, json=lesson, timeout=120.0)
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "overlap_empty"
    assert refused.json()["error"]["details"]["emptySessionIds"] == []
    placed = await api.post(
        "/v1/coach/offerings", headers={**thead, "Idempotency-Key": uuid4().hex}, json={**lesson, "allowOverlap": True, "removeEmpty": True}, timeout=120.0
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    gotten = await api.get(f"/v1/coach/sessions/{ongoing['id']}", headers=thead, timeout=120.0)
    assert gotten.status_code == 200, gotten.text[:300]
    assert gotten.json()["status"] == "scheduled"
    ava, _ = await people.player("Ava Patel")
    await database.query(
        "INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents)"
        " SELECT 'bkg_attended', s.id, s.offering_id, s.provider_id, $2, 'Ava Patel', $3, 'attended', 0 FROM sessions s WHERE s.id = $1",
        [ongoing["id"], ava["playerId"], ava["userId"]],
    )
    clash = await api.post(
        "/v1/coach/offerings",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={**lesson, "title": "Another", "startTime": "13:40"},
        timeout=120.0,
    )
    assert clash.status_code == 409, clash.text[:300]
    assert clash.json()["error"]["details"]["reason"] == "clash"
    assert clash.json()["error"]["details"]["other"]["title"] == "Clinic"


async def test_move_onto_booked_edited_session_of_same_series(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    tue = _weekday(2)
    thu = _weekday(4)
    made = await world.lesson(
        teacher,
        title="Group",
        capacity=6,
        methods=["cash"],
        priceCents=3000,
        startDate=world.in_days(2),
        startTime="18:00",
        repeatWeekdays=[tue, thu],
    )
    oid = made["offering"]["id"]
    first, second = (await people.session_ids(oid))[:2]
    maya, _ = await people.player("Maya Chen")
    await people.book(api, maya, second, method="cash")
    noted = await api.patch(f"/v1/coach/sessions/{second}", headers=thead, json={"note": "Court 4"}, timeout=120.0)
    assert noted.status_code == 200, noted.text[:300]
    [row] = await database.query("SELECT detached FROM sessions WHERE id = $1", [second])
    assert row["detached"] is True
    taken = await api.post(
        f"/v1/coach/sessions/{first}/move", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"date": world.in_days(4)}, timeout=120.0
    )
    assert taken.status_code == 409, taken.text[:300]
    assert taken.json()["error"]["details"]["reason"] == "series_time_taken"
    clash = await api.post(
        f"/v1/coach/sessions/{first}/move",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"date": world.in_days(4), "startTime": "18:30"},
        timeout=120.0,
    )
    assert clash.status_code == 409, clash.text[:300]
    assert clash.json()["error"]["details"]["reason"] == "overlap_booked"
