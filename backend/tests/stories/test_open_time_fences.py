from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _open_world(api: httpx.AsyncClient) -> tuple[dict, dict, dict]:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    court = (await api.post("/v1/coach/courts", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"name": "Center"})).json()
    await api.patch("/v1/coach/settings", headers=coach, json={"privateMinutes": 60, "ratePrivateCents": 8000})
    week = [{"weekday": day, "startTime": "08:00", "endTime": "20:00", "courtId": court["id"]} for day in range(7)]
    assert (await api.put("/v1/coach/hours", headers=coach, json={"hours": week})).status_code == 200
    [found] = await _db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    player = await on_the_phone(await world.player("Pat Parent"))
    times = (await api.get(f"/v1/coaches/{found['slug']}/open-times", headers=player, params={"role": "private", "days": 3})).json()
    slot = next(slot for day in times["days"] for slot in day["slots"])
    return teacher, player, slot


async def test_tampered_slot_token_books_nothing(api: httpx.AsyncClient) -> None:
    _, player, slot = await _open_world(api)
    token = slot["slotToken"]
    swapped = token[:-2] + ("AA" if not token.endswith("AA") else "BB")
    denied = await api.post("/v1/open-times/book", headers={**player, "Idempotency-Key": uuid4().hex}, json={"slotToken": swapped, "method": "cash"})
    assert refusal(denied)[0] in (400, 404, 409, 422), denied.text[:200]
    rows = await _db.db.query("SELECT count(*) AS n FROM bookings")
    assert rows[0]["n"] == 0


async def test_second_player_loses_the_same_slot(api: httpx.AsyncClient) -> None:
    _, first, slot = await _open_world(api)
    keyed = {**first, "Idempotency-Key": uuid4().hex}
    made = await api.post("/v1/open-times/book", headers=keyed, json={"slotToken": slot["slotToken"], "method": "cash"})
    assert made.status_code == 201, made.text[:200]
    second = await on_the_phone(await world.player("Sam Second"))
    lost = await api.post("/v1/open-times/book", headers={**second, "Idempotency-Key": uuid4().hex}, json={"slotToken": slot["slotToken"], "method": "cash"})
    assert refusal(lost)[0] == 409, lost.text[:200]
    rows = await _db.db.query("SELECT count(*) AS n FROM bookings WHERE status = 'confirmed'")
    assert rows[0]["n"] == 1


async def test_open_times_hide_court_identity(api: httpx.AsyncClient) -> None:
    _, player, slot = await _open_world(api)
    assert slot.get("courtId") is None and "court" not in slot
    stranger = await api.get("/v1/coaches/nope/open-times", headers=player, params={"role": "private", "days": 3})
    assert stranger.status_code == 404, stranger.text[:200]
