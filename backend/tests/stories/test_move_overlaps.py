import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _two_clashing_sessions() -> tuple[dict, str, str, str]:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    first = await world.lesson(teacher, priceCents=5000, methods=["cash"], startTime="18:00", durationMinutes=60)
    second = await world.lesson(teacher, priceCents=5000, methods=["cash"], startTime="19:00", durationMinutes=60)
    [a] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [first["offering"]["id"]])
    [b] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [second["offering"]["id"]])
    [day] = await _db.db.query(
        "SELECT ((s.starts_at AT TIME ZONE o.timezone)::date)::text AS day FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1",
        [a["id"]],
    )
    return teacher, a["id"], b["id"], day["day"]


async def test_move_onto_a_booked_clash_is_409_with_detail(api: httpx.AsyncClient) -> None:
    teacher, first_id, second_id, day = await _two_clashing_sessions()
    person = await world.player()
    booking = await world.booked(person, second_id, method="cash")
    assert booking["booking"]["id"]
    coach = await on_the_phone(teacher)
    clash = await api.post(f"/v1/coach/sessions/{first_id}/move", headers=coach, json={"date": day, "startTime": "18:30"})
    assert refusal(clash)[0:2] == (409, "conflict"), clash.text[:200]
    assert clash.json()["error"]["details"]["reason"] == "overlap_booked"
    assert clash.json()["error"]["details"]["clash"]["title"]
    assert clash.json()["error"]["details"]["clash"]["startsAt"]


async def test_coach_override_moves_onto_the_clash(api: httpx.AsyncClient) -> None:
    teacher, first_id, second_id, day = await _two_clashing_sessions()
    person = await world.player()
    await world.booked(person, second_id, method="cash")
    coach = await on_the_phone(teacher)
    moved = await api.post(f"/v1/coach/sessions/{first_id}/move", headers=coach, json={"date": day, "startTime": "18:30", "allowOverlap": True})
    assert moved.status_code == 200, moved.text[:200]
    [at] = await _db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [first_id])
    assert at["starts_at"] is not None


async def test_non_coach_override_is_refused(api: httpx.AsyncClient) -> None:
    _, first_id, second_id, day = await _two_clashing_sessions()
    person = await world.player()
    await world.booked(person, second_id, method="cash")
    stranger = await on_the_phone(await world.coach("Sam Coach"))
    denied = await api.post(f"/v1/coach/sessions/{first_id}/move", headers=stranger, json={"date": day, "startTime": "18:30", "allowOverlap": True})
    assert denied.status_code in (403, 404), denied.text[:200]
