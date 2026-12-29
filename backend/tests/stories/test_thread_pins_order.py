from datetime import timedelta

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _booked_pair(api: httpx.AsyncClient) -> tuple[dict, dict, str, str, str]:
    teacher, coach = await help.coach("Coach Alex")
    await help.pay_methods(api, coach)
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    court = await api.post("/v1/coach/courts", headers=coach, json={"name": "Acorn Park"})
    assert court.status_code in (200, 201), court.text[:300]
    await _db.db.query("UPDATE courts SET latitude = 37.7, longitude = -122.4 WHERE id = $1", [court.json()["id"]])
    far = await api.post("/v1/coach/courts", headers=coach, json={"name": "Far Field"})
    assert far.status_code in (200, 201), far.text[:300]
    await _db.db.query("UPDATE courts SET latitude = 37.9, longitude = -122.1 WHERE id = $1", [far.json()["id"]])
    first = await help.series(teacher, title="First", capacity=6, priceCents=0, methods=[], audience="adults", startDate=world.in_days(3))
    second = await help.series(teacher, title="Second", capacity=6, priceCents=0, methods=[], audience="adults", startDate=world.in_days(4))
    for sid, court_id in ((first, court.json()["id"]), (second, far.json()["id"])):
        moved = await api.patch(f"/v1/coach/sessions/{sid}", headers=coach, json={"courtId": court_id})
        assert moved.status_code == 200, moved.text[:300]
        await help.book(api, maya, sid, method="cash")
    return teacher, coach, mine, first, second


async def test_thread_pins_put_the_running_lesson_first(api: httpx.AsyncClient) -> None:
    teacher, _coach, mine, first, second = await _booked_pair(api)
    now = world.now_utc()
    await _db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1", [first, now - timedelta(minutes=30), now + timedelta(minutes=30)])
    opened = await api.post("/v1/threads", headers=mine, json={"providerId": teacher["providerId"]})
    assert opened.status_code in (200, 201), opened.text[:300]
    pins = await api.get(f"/v1/threads/{opened.json()['threadId']}/locations", headers=mine)
    assert pins.status_code == 200, pins.text[:300]
    ids = [pin["id"] for pin in pins.json()["locations"]]
    assert ids == [first, second]
