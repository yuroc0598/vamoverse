from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def test_a_family_books_an_open_time(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach, player = await on_the_phone(teacher), await on_the_phone(await world.player())
    court = (await api.post("/v1/coach/courts", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"name": "Center"})).json()
    await api.patch("/v1/coach/settings", headers=coach, json={"privateMinutes": 60, "ratePrivateCents": 8000})
    week = [{"weekday": day, "startTime": "08:00", "endTime": "20:00", "courtId": court["id"]} for day in range(7)]
    assert (await api.put("/v1/coach/hours", headers=coach, json={"hours": week})).status_code == 200
    [found] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    times = (await api.get(f"/v1/coaches/{found['slug']}/open-times", headers=player, params={"role": "private", "days": 3})).json()
    slot = next(slot for day in times["days"] for slot in day["slots"])
    wish = {"slotToken": slot["slotToken"], "method": "cash"}
    keyed = {**player, "Idempotency-Key": uuid4().hex}
    booked = await api.post("/v1/open-times/book", headers=keyed, json=wish)
    assert (booked.status_code, booked.json()["booking"]["status"], booked.json()["booking"]["priceCents"]) == (201, "confirmed", 8000)
    assert (await api.post("/v1/open-times/book", headers=keyed, json=wish)).json() == booked.json()
    [made] = await db.db.query("SELECT count(*)::int AS n FROM bookings WHERE status = 'confirmed'")
    assert made["n"] == 1
