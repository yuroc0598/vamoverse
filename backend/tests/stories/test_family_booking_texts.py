from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as _people


async def test_move_ask_shown_then_declined_cancels(api: httpx.AsyncClient) -> None:
    teacher, team = await _people.coach("Alex Rivera")
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=0, methods=[])
    session = await _people.session_id(group["offering"]["id"])
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session})
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    assert (
        await api.post(f"/v1/coach/sessions/{session}/move", headers={**team, "Idempotency-Key": uuid4().hex}, json={"startTime": "19:30"})
    ).status_code == 200
    detail = await api.get(f"/v1/bookings/{bid}", headers=mine)
    assert detail.status_code == 200, detail.text[:300]
    assert detail.json()["moveAsk"] is not None
    assert "Alex" in detail.json()["moveAsk"]["text"]
    declined = await api.post(f"/v1/bookings/{bid}/decline-change", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert declined.status_code == 200, declined.text[:300]
    [st] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [bid])
    assert st["status"] == "cancelled"


async def test_series_cancel_all_cancels_together(api: httpx.AsyncClient) -> None:
    teacher, _team = await _people.coach("Alex Rivera")
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=0, methods=[], audience="juniors", repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 3", [group["offering"]["id"]])
    dave = await world.player("Dave Kim")
    [noah] = await _people.kids(dave, ("Noah Kim",))
    mine = await on_the_phone(dave)
    ids = []
    for session in sessions:
        made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "playerIds": [noah["id"]]})
        assert made.status_code == 201, made.text[:300]
        ids.append(made.json()["booking"]["id"])
    before = await api.get(f"/v1/bookings/{ids[0]}", headers=mine)
    assert before.json()["cancelAll"]["count"] == 3
    assert "3" in before.json()["cancelAll"]["confirm"]
    assert (await api.post(f"/v1/bookings/{ids[0]}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": True})).status_code == 200
    rows = await _db.db.query("SELECT status FROM bookings WHERE id = ANY($1)", [ids])
    assert [r["status"] for r in rows] == ["cancelled", "cancelled", "cancelled"]


async def test_day_preview_groups_same_payer_lines(api: httpx.AsyncClient) -> None:
    teacher, team = await _people.coach("Alex Rivera")
    first = await world.lesson(teacher, kind="private", capacity=1, title="Morning", priceCents=9000, methods=["cash"], startTime="09:00")
    second = await world.lesson(teacher, kind="private", capacity=1, title="Evening", priceCents=9000, methods=["cash"], startTime="18:00")
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    for offering in (first, second):
        made = await api.post(
            "/v1/bookings",
            headers={**mine, "Idempotency-Key": uuid4().hex},
            json={"sessionId": await _people.session_id(offering["offering"]["id"]), "method": "cash"},
        )
        assert made.status_code == 201, made.text[:300]
    [day] = await _db.db.query(
        "SELECT (starts_at AT TIME ZONE 'America/Los_Angeles')::date::text AS d FROM sessions WHERE id = $1",
        [await _people.session_id(first["offering"]["id"])],
    )
    managed = await api.get(f"/v1/coach/sessions/{await _people.session_id(first['offering']['id'])}", headers=team)
    assert managed.status_code == 200, managed.text[:300]
    assert "both lessons" in managed.json()["rainOutConfirm"]
    assert "Maya" in managed.json()["rainOutConfirm"]
    assert day


async def test_order_detail_combines_two_owing_siblings(api: httpx.AsyncClient) -> None:
    teacher, _team = await _people.coach("Alex Rivera")
    group = await world.lesson(teacher, kind="group", title="Kids clinic", capacity=4, audience="juniors", priceCents=9000, methods=["cash"])
    session = await _people.session_id(group["offering"]["id"])
    dave = await world.player("Dave Kim")
    [noah, leo] = await _people.kids(dave, ("Noah Kim", "Leo Kim"))
    mine = await on_the_phone(dave)
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "playerIds": [noah["id"], leo["id"]], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["order"] is not None
    [first] = await _db.db.query("SELECT id FROM bookings WHERE session_id = $1 ORDER BY created_at LIMIT 1", [session])
    detail = await api.get(f"/v1/bookings/{first['id']}", headers=mine)
    assert detail.status_code == 200, detail.text[:300]
    assert detail.json()["order"] is not None
    assert detail.json()["balanceDueCents"] == 18000
