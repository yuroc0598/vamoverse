import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def test_session_and_series_skills_and_level_gates(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Alex Rivera")
    made = await world.lesson(teacher, kind="private", title="Private", capacity=1, audience="all", methods=["cash"], priceCents=9000)
    session = await people.session_id(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    maya_id = await people.player_id(maya["userId"])
    await people.book(api, maya, session, method="cash")
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '2 hours' WHERE id = $1", [session])
    await _db.db.query("UPDATE bookings SET status = 'attended' WHERE session_id = $1", [session])
    focus = await api.put(f"/v1/coach/sessions/{session}/skills", headers=coach, json={"skills": ["volley"]})
    assert focus.status_code == 200, focus.text[:300]
    assert focus.json()["skills"] == ["volley"] and isinstance(focus.json()["text"], str)
    series = await api.put(f"/v1/coach/offerings/{made['offering']['id']}/skills", headers=coach, json={"skills": ["serve"]})
    assert series.status_code == 200, series.text[:300]
    leveled = await api.put(f"/v1/coach/players/{maya_id}/progress/volley", headers=coach, json={"tier": 2})
    assert leveled.status_code == 200, leveled.text[:300]
    assert leveled.json()["canSetLevel"] is True
    mine = await api.get(f"/v1/players/{maya_id}/progress", headers=await on_the_phone(maya))
    assert mine.status_code == 200, mine.text[:300]
    assert mine.json()["canSetLevel"] is False
