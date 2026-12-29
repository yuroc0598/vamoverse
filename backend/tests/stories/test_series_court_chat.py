from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.stories import people


async def test_group_court_change_tells_group_chat(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    first_court = await api.post("/v1/coach/courts", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"name": "Acorn Park"}, timeout=120.0)
    assert first_court.status_code in (200, 201), first_court.text[:300]
    second_court = await api.post("/v1/coach/courts", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"name": "Berry Field"}, timeout=120.0)
    assert second_court.status_code in (200, 201), second_court.text[:300]
    made = await world.lesson(
        teacher,
        kind="group",
        title="Clinic",
        capacity=6,
        priceCents=3000,
        methods=["cash"],
        startDate=world.in_days(2),
        startTime="18:00",
        courtId=first_court.json()["id"],
    )
    oid = made["offering"]["id"]
    [sid] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [oid])
    maya, _ = await people.player("Maya Chen")
    await people.book(api, maya, sid["id"], method="cash")
    changed = await api.patch(f"/v1/coach/offerings/{oid}", headers=thead, json={"courtId": second_court.json()["id"]}, timeout=120.0)
    assert changed.status_code == 200, changed.text[:300]
    lines = await database.query(
        "SELECT title, body FROM messages WHERE kind = 'update' AND update_kind = 'court_changed' AND subject_type = 'session' AND subject_id = $1",
        [sid["id"]],
    )
    assert len(lines) == 2
    assert sorted(line["body"] for line in lines) == [
        "Alex moved Clinic to Berry Field.",
        "You moved Clinic to Berry Field.",
    ]
