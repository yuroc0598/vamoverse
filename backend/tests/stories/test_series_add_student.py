from datetime import date
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


def _weekday(n: int) -> int:
    return date.fromisoformat(world.in_days(n)).isoweekday() % 7


async def _junior_student(api: httpx.AsyncClient, teacher: dict, thead: dict) -> tuple[dict, dict]:
    dave = await world.player("Dave Kim")
    birth_year = date.fromisoformat(world.in_days(0)).year - 12
    leo = await world.junior(dave, "Leo Kim", birth_year)
    [code] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post(
        "/v1/me/coaches",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"code": code["code"], "playerId": leo["id"]},
        timeout=120.0,
    )
    assert joined.status_code in (200, 201), joined.text[:300]
    return dave, leo


async def test_adds_junior_to_every_week_naming_full_date(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    day = _weekday(2)
    made = await world.lesson(
        teacher,
        kind="private",
        title="Private",
        capacity=1,
        audience="adults",
        methods=["cash"],
        priceCents=9000,
        startDate=world.in_days(2),
        startTime="18:00",
        repeatWeekdays=[day],
    )
    ids = await people.session_ids(made["offering"]["id"])
    assert len(ids) > 2
    _, leo = await _junior_student(api, teacher, thead)
    taken, _ = await people.player("Maya Chen")
    await people.book(api, taken, ids[1], method="cash")
    added = await api.post(f"/v1/coach/sessions/{ids[0]}/players", headers=thead, json={"playerId": leo["id"], "allFuture": True}, timeout=120.0)
    assert added.status_code in (200, 201), added.text[:300]
    body = added.json()
    assert body["added"] == len(ids) - 1
    [full] = await database.query("SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'Mon FMDD') AS d FROM sessions WHERE id = $1", [ids[1]])
    assert body["message"] == (f"Added Leo Kim to {len(ids) - 1} lessons. Dave Kim needs to confirm. Leo Kim wasn’t added to {full['d']}: that lesson is full.")


async def test_creates_student_series_visible_only_to_them(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    _, leo = await _junior_student(api, teacher, thead)
    created = await api.post(
        "/v1/coach/offerings",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "private",
            "title": "Private lesson",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["cash"],
            "startDate": world.in_days(2),
            "startTime": "17:00",
            "durationMinutes": 60,
            "repeatWeekdays": [_weekday(2)],
            "holidays": "keep",
            "forPlayerId": leo["id"],
        },
        timeout=120.0,
    )
    assert created.status_code in (200, 201), created.text[:300]
    body = created.json()
    assert body["booked"] == body["sessionsCreated"]
    assert body["onlyFor"] == {
        "playerId": leo["id"],
        "name": "Leo Kim",
        "text": "Only Leo Kim can see this lesson",
        "phoneText": None,
        "bookerName": "Dave Kim",
    }
    assert body["offering"]["visibility"] == "invite"
    assert body["offering"]["audience"] == "juniors"
    assert body["offering"]["levelSystem"] is None
    [n] = await database.query(
        "SELECT count(*)::int AS n FROM bookings WHERE offering_id = $1 AND player_id = $2 AND status = 'invited'", [body["offering"]["id"], leo["id"]]
    )
    assert n["n"] == body["sessionsCreated"]
    [slug] = await database.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    public = await api.get(f"/v1/coaches/{slug['slug']}/open-times", timeout=120.0)
    assert body["offering"]["id"] not in public.text
    [sid] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [body["offering"]["id"]])
    stranger, _ = await people.player("Sam Okafor")
    denied = await api.post("/v1/bookings", headers=keyed(await on_the_phone(stranger)), json={"sessionId": sid["id"], "method": "cash"}, timeout=120.0)
    assert denied.status_code == 403, denied.text[:300]
