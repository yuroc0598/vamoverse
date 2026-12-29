import httpx

from app.core import clock
from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import business_at


async def _placed(teacher: dict, title: str, start: str, end: str) -> str:
    made = await world.lesson(teacher, kind="private", capacity=1, audience="all", priceCents=9000, methods=["cash"], title=title)
    session = {"id": await people.session_id(made["offering"]["id"])}
    await _db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1", [session["id"], start, end])
    return session["id"]


async def test_move_onto_a_booked_clash_is_409_and_moves_nothing(api: httpx.AsyncClient) -> None:
    _, coach, _, _, a, _b, _ = await _world_with(api)
    [before] = await _db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [a])
    err = await api.post(f"/v1/coach/sessions/{a}/move", headers=coach, json={"date": world.in_days(3), "startTime": "09:15"})
    assert refusal(err)[0:2] == (409, "conflict"), err.text[:200]
    assert err.json()["error"]["details"]["reason"] == "overlap_booked"
    assert "Booked private" in err.json()["error"]["message"]
    [after] = await _db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [a])
    assert after["starts_at"] == before["starts_at"]


async def _world_with(api: httpx.AsyncClient) -> tuple[dict, dict, dict, dict, str, str, str]:
    business_at(world.now_utc().strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    teacher, coach = await people.coach()
    maya = await world.player("Maya Chen")
    zoe = await world.player("Zoe Patel")
    a = await _placed(teacher, "Private A", world.la_stamp(world.in_days(3), "11:00"), world.la_stamp(world.in_days(3), "12:00"))
    b = await _placed(teacher, "Booked private", world.la_stamp(world.in_days(3), "09:30"), world.la_stamp(world.in_days(3), "10:30"))
    made = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": a, "method": "cash"})
    assert made.status_code == 201, made.text[:200]
    other = await api.post("/v1/bookings", headers=await on_the_phone(zoe), json={"sessionId": b, "method": "cash"})
    assert other.status_code == 201, other.text[:200]
    return teacher, coach, maya, zoe, a, b, made.json()["booking"]["id"]


async def test_clash_details_carry_title_times_and_zone(api: httpx.AsyncClient) -> None:
    _, coach, _, _, a, _, _ = await _world_with(api)
    err = await api.post(f"/v1/coach/sessions/{a}/move", headers=coach, json={"date": world.in_days(3), "startTime": "09:15"})
    clash = err.json()["error"]["details"]["clash"]
    assert clash["title"] == "Booked private"
    assert clash["startsAt"].startswith(world.utc_stamp(world.in_days(3), "09:30"))
    assert clash["endsAt"].startswith(world.utc_stamp(world.in_days(3), "10:30"))
    assert clash["timezone"]


async def test_update_and_preview_answer_the_same_clash(api: httpx.AsyncClient) -> None:
    teacher, coach, _, _, _, _, _ = await _world_with(api)
    mover = await _placed(teacher, "Mover", world.la_stamp(world.in_days(3), "13:00"), world.la_stamp(world.in_days(3), "14:00"))
    body = {"date": world.in_days(3), "startTime": "09:15"}
    updated = await api.patch(f"/v1/coach/sessions/{mover}", headers=coach, json=body)
    assert refusal(updated)[0:2] == (409, "conflict"), updated.text[:200]
    assert updated.json()["error"]["details"]["reason"] == "overlap_booked"
    preview = await api.post(f"/v1/coach/sessions/{mover}/move-preview", headers=coach, json=body)
    assert refusal(preview)[0:2] == (409, "conflict"), preview.text[:200]
    assert preview.json()["error"]["details"]["reason"] == "overlap_booked"


async def test_empty_overlap_asks_and_move_anyway_lands(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    business_at(world.now_utc().strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    mover = await _placed(teacher, "Mover", world.la_stamp(world.in_days(3), "11:00"), world.la_stamp(world.in_days(3), "12:00"))
    open_id = await _placed(teacher, "Open", world.la_stamp(world.in_days(3), "15:00"), world.la_stamp(world.in_days(3), "16:00"))
    body = {"date": world.in_days(3), "startTime": "15:30"}
    err = await api.post(f"/v1/coach/sessions/{mover}/move", headers=coach, json=body)
    assert refusal(err)[0:2] == (409, "conflict"), err.text[:200]
    assert err.json()["error"]["details"]["reason"] == "overlap_empty"
    assert open_id in err.json()["error"]["details"]["emptySessionIds"]
    done = await api.post(f"/v1/coach/sessions/{mover}/move", headers=coach, json={**body, "allowOverlap": True, "removeEmpty": True})
    assert done.json()["moved"] is True, done.text[:200]
    [row] = await _db.db.query("SELECT status FROM sessions WHERE id = $1", [open_id])
    assert row["status"] == "cancelled"


async def test_coach_override_moves_and_posts_the_update_line(api: httpx.AsyncClient) -> None:
    teacher, coach, _maya, _zoe, a, b, _ = await _world_with(api)
    done = await api.post(f"/v1/coach/sessions/{a}/move", headers=coach, json={"date": world.in_days(3), "startTime": "09:15", "allowOverlap": True})
    assert done.json()["moved"] is True, done.text[:200]
    [row] = await _db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [a])
    assert clock.iso(row["starts_at"]).startswith(world.utc_stamp(world.in_days(3), "09:15"))
    [other] = await _db.db.query("SELECT status FROM sessions WHERE id = $1", [b])
    assert other["status"] == "scheduled"
    kinds = await _db.db.query(
        "SELECT DISTINCT update_kind AS kind FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE provider_id = $1) AND kind = 'update'",
        [teacher["providerId"]],
    )
    assert "booking_moved" in [row["kind"] for row in kinds]


async def test_booked_session_update_refuses_but_empty_moves_with_override(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    business_at(world.now_utc().strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    a = await _placed(teacher, "Private A", world.la_stamp(world.in_days(3), "11:00"), world.la_stamp(world.in_days(3), "12:00"))
    await api.post("/v1/bookings", headers=await on_the_phone(await world.player("Maya Chen")), json={"sessionId": a, "method": "cash"})
    blocked = await api.patch(f"/v1/coach/sessions/{a}", headers=coach, json={"date": world.in_days(3), "startTime": "09:15"})
    assert refusal(blocked)[0:2] == (409, "conflict"), blocked.text[:200]
    assert blocked.json()["error"]["details"]["reason"] == "move_needed"
    c = await _placed(teacher, "Private C", world.la_stamp(world.in_days(3), "11:00"), world.la_stamp(world.in_days(3), "12:00"))
    await _placed(teacher, "Private D", world.la_stamp(world.in_days(3), "09:30"), world.la_stamp(world.in_days(3), "10:30"))
    clash = await api.patch(f"/v1/coach/sessions/{c}", headers=coach, json={"date": world.in_days(3), "startTime": "09:15"})
    assert refusal(clash)[0:2] == (409, "conflict"), clash.text[:200]
    moved = await api.patch(f"/v1/coach/sessions/{c}", headers=coach, json={"date": world.in_days(3), "startTime": "09:15", "allowOverlap": True})
    assert moved.status_code == 200, moved.text[:200]
    [row] = await _db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [c])
    assert clock.iso(row["starts_at"]).startswith(world.utc_stamp(world.in_days(3), "09:15"))
