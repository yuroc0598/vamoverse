import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import money, people


async def _updates(api: httpx.AsyncClient, headers: dict, thread: str, kind: str) -> list[dict]:
    seen = await api.get(f"/v1/threads/{thread}/messages", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return [m["update"] for m in seen.json()["messages"] if (m.get("update") or {}).get("kind") == kind]


async def test_decline_clears_the_move_ask_everywhere(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    await people.pay_methods(api, coach, cash=False)
    made = await world.lesson(teacher, kind="private", title="Private", capacity=1, audience="all", methods=["venmo"], priceCents=6000)
    session = await people.session_id(made["offering"]["id"])
    maya = await world.player("Maya Chen")
    booked = await people.book(api, maya, session, method="venmo")
    opened = await api.post("/v1/threads", headers=await on_the_phone(maya), json={"userId": teacher["userId"]})
    assert opened.status_code in (200, 201), opened.text[:300]
    thread = opened.json()["threadId"]
    moved = await api.post(f"/v1/coach/sessions/{session}/move", headers=coach, json={"startTime": "20:30"})
    assert moved.status_code == 200, moved.text[:300]
    maya_headers = await on_the_phone(maya)
    todo = await api.get("/v1/todo", headers=maya_headers)
    assert "move_ok" in [card["kind"] for card in todo.json()["cards"]]
    [ask] = await _updates(api, maya_headers, thread, "booking_moved")
    assert (ask["action"]["label"], ask["secondAction"]["label"]) == ("OK", "Can’t make it")
    done = await api.post(f"/v1/bookings/{booked['booking']['id']}/decline-change", headers=maya_headers, json={})
    assert done.status_code == 200, done.text[:300]
    assert "moved this lesson, so cancelling is free" in done.json()["message"]
    mine = await money.notes(maya["userId"], "booking.cancelled")
    assert [(row["title"]) for row in mine] == ["Cancelled: Private"]
    todo = await api.get("/v1/todo", headers=maya_headers)
    assert "move_ok" not in [card["kind"] for card in todo.json()["cards"]]
    [settled] = await _updates(api, maya_headers, thread, "booking_moved")
    assert settled["action"]["label"] == "View booking"
    assert settled["action"]["path"].startswith("/b/")
    assert settled["secondAction"] is None
    for path in ("answer-move", "accept-change"):
        body = {"answer": "ok"} if path == "answer-move" else {}
        again = await api.post(f"/v1/bookings/{booked['booking']['id']}/{path}", headers=maya_headers, json=body)
        assert refusal(again)[2] == "nothing_to_answer", again.text[:200]
    theirs = await money.notes(teacher["userId"], "booking.cancelled")
    assert len(theirs) > 0
    [row] = await _db.db.query("SELECT status, move_declined_at AS declined FROM bookings WHERE id = $1", [booked["booking"]["id"]])
    assert (row["status"], row["declined"] is not None) == ("cancelled", True)
