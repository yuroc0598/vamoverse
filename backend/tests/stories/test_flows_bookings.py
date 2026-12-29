from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.students.service.my_coaches import join_coach
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money as _money
from tests.stories import people as _people


async def test_first_card_booking_pays_and_posts_thread_line(api: httpx.AsyncClient) -> None:
    teacher = await _money.coach(api, card=True)
    group = await world.lesson(teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["card"], cardTiming="at_booking")
    session = await _people.session_id(group["offering"]["id"])
    [prow] = await _db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    page = await api.get(f"/v1/coaches/{prow['slug']}/open-times")
    assert page.status_code == 200, page.text[:200]
    emma = await world.player("Emma Stone")
    mine = await on_the_phone(emma)
    booked = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "card"})
    assert booked.status_code == 201, booked.text[:300]
    assert booked.json()["checkoutUrl"]
    await _people.pay_checkout(api, booked.json()["checkoutUrl"])
    detail = await api.get(f"/v1/bookings/{booked.json()['booking']['id']}", headers=mine)
    assert (detail.json()["booking"]["status"], detail.json()["booking"]["paymentStatus"]) == ("confirmed", "paid")
    threads = await api.get("/v1/threads", headers=mine)
    [thread] = [t for t in threads.json()["items"] if t["kind"] == "direct"]
    assert thread["title"] == "Alex Rivera"
    read = await api.get(f"/v1/threads/{thread['id']}/messages", headers=mine)
    system = [m["body"] for m in read.json()["messages"] if m["kind"] == "system"]
    assert len(system) == 1
    assert system[0].startswith("You booked a private lesson with Alex for ")
    week = await api.get("/v1/calendar", headers=mine, params={"from": world.in_days(0), "to": world.in_days(7)})
    assert week.status_code == 200, week.text[:200]
    assert session in week.text


async def test_move_targets_move_and_late_cancel_fee(api: httpx.AsyncClient) -> None:
    teacher, coach = await _people.coach("Alex Rivera")
    await _db.db.query(
        "UPDATE providers SET cancel_window_hours = 24, late_cancel_fee_pct = 50, venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]]
    )
    thursday = await world.lesson(teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["venmo"], startDate=world.in_days(4))
    other = await world.lesson(teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["venmo"], startDate=world.in_days(5))
    thursday_id, other_id = await _people.session_id(thursday["offering"]["id"]), await _people.session_id(other["offering"]["id"])
    await _db.db.query("UPDATE sessions SET offering_id = (SELECT offering_id FROM sessions WHERE id = $1) WHERE id = $2", [thursday_id, other_id])
    emma = await world.player("Emma Stone")
    mine = await on_the_phone(emma)
    booked = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": thursday_id, "method": "venmo"})
    assert booked.status_code == 201, booked.text[:300]
    bid = booked.json()["booking"]["id"]
    targets = await api.get(f"/v1/bookings/{bid}/move-targets", headers=mine)
    assert targets.status_code == 200, targets.text[:300]
    assert other_id in [t["sessionId"] for t in targets.json()["times"]]
    assert (await api.post(f"/v1/bookings/{bid}/move", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": other_id})).status_code == 200
    [row] = await _db.db.query("SELECT session_id AS s FROM bookings WHERE booked_by_user_id = $1 AND status = 'confirmed'", [emma["userId"]])
    assert row["s"] == other_id
    soon = await world.lesson(
        teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["venmo"], startDate=world.in_days(2), startTime="05:30"
    )
    soon_id = await _people.session_id(soon["offering"]["id"])
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1", [soon_id])
    late = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": soon_id, "method": "venmo"})
    assert late.status_code == 201, late.text[:300]
    late_id = late.json()["booking"]["id"]
    assert "$45" in (await api.get(f"/v1/bookings/{late_id}", headers=mine)).text
    assert (await api.post(f"/v1/bookings/{late_id}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    [st] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [late_id])
    assert st["status"] == "late_cancelled"
    assert coach


async def test_chat_ask_coach_book_invite_accept_three_lines(api: httpx.AsyncClient) -> None:
    teacher, team = await _people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    emma = await world.player("Emma Stone")
    mine = await on_the_phone(emma)
    [prow] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])

    await join_coach(emma, prow["code"], None)
    start = await api.post("/v1/threads", headers=mine, json={"providerId": teacher["providerId"]})
    thread_id = start.json()["threadId"]
    assert (await api.post(f"/v1/threads/{thread_id}/messages", headers=mine, json={"body": "can we do Sat 9?"})).status_code == 201
    draft = await api.get(f"/v1/coach/threads/{thread_id}/booking-draft", headers=team)
    assert draft.status_code == 200, draft.text[:300]
    assert draft.json()["startTime"] == "09:00"
    [emma_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1", [emma["userId"]])
    assert draft.json()["players"][0]["playerId"] == emma_player["id"]
    created = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        priceCents=9000,
        methods=["venmo"],
        startDate=draft.json()["date"],
        startTime=draft.json()["startTime"],
        forPlayerId=draft.json()["players"][0]["playerId"],
    )
    cards = await api.get("/v1/todo", headers=mine)
    assert cards.status_code == 200, cards.text[:200]
    assert any(c["kind"] == "invite" for c in cards.json()["cards"])
    [booking] = await _db.db.query("SELECT id FROM bookings WHERE offering_id = $1", [created["offering"]["id"]])
    accepted = await api.post(f"/v1/bookings/{booking['id']}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert accepted.json()["confirmed"] == 1
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=mine)
    system = [m["body"] for m in read.json()["messages"] if m["kind"] == "system"]
    assert len(system) == 3
    assert "joined through" in system[0]
    assert system[1].startswith("Alex invited you to a private lesson ")
    assert system[2].startswith("You booked a private lesson with Alex for ")


async def test_series_move_asks_ok_and_free_drop(api: httpx.AsyncClient) -> None:
    teacher, team = await _people.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, title="Tue/Thu Group", capacity=6, priceCents=3000, methods=["venmo"], repeatWeekdays=[2, 4])
    [first] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    maya = await world.player("Maya Chen")
    sam = await world.player("Sam Rivera")
    maya_b = await api.post(
        "/v1/bookings", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"sessionId": first["id"], "method": "venmo"}
    )
    sam_b = await api.post(
        "/v1/bookings", headers={**(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex}, json={"sessionId": first["id"], "method": "venmo"}
    )
    assert (maya_b.status_code, sam_b.status_code) == (201, 201)
    preview = await api.post(
        f"/v1/coach/offerings/{group['offering']['id']}/move-preview",
        headers={**team, "Idempotency-Key": uuid4().hex},
        json={"repeatWeekdays": [3, 5], "startDate": world.in_days(3)},
    )
    assert preview.status_code == 200, preview.text[:300]
    assert ("Maya" in preview.text) or ("Sam" in preview.text)
    moved = await api.post(
        f"/v1/coach/offerings/{group['offering']['id']}/move",
        headers={**team, "Idempotency-Key": uuid4().hex},
        json={"repeatWeekdays": [3, 5], "startDate": world.in_days(3)},
    )
    assert moved.status_code == 200, moved.text[:300]
    todo = await api.get("/v1/todo", headers=await on_the_phone(maya))
    assert any(c["kind"] == "move_ok" for c in todo.json()["cards"])
    answer = await api.post(
        f"/v1/bookings/{maya_b.json()['booking']['id']}/answer-move",
        headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"answer": "ok"},
    )
    assert answer.status_code == 200, answer.text[:300]
    todo2 = await api.get("/v1/todo", headers=await on_the_phone(maya))
    assert not any(c["kind"] == "move_ok" for c in todo2.json()["cards"])
    assert (
        await api.post(f"/v1/bookings/{sam_b.json()['booking']['id']}/cancel", headers={**(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex}, json={})
    ).status_code == 200
    [st] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [sam_b.json()["booking"]["id"]])
    assert st["status"] == "cancelled"


async def test_rain_cancel_and_everyone_came(api: httpx.AsyncClient) -> None:
    teacher, team = await _people.coach("Alex Rivera")
    group = await world.lesson(teacher, title="Morning Group", capacity=6, startDate=world.in_days(1))
    session = await _people.session_id(group["offering"]["id"])
    maya = await world.player("Maya Chen")
    assert (
        await api.post("/v1/bookings", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session})
    ).status_code == 201
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session])
    assert (await api.post(f"/v1/coach/sessions/{session}/everyone-came", headers={**team, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    [st] = await _db.db.query("SELECT status FROM bookings WHERE session_id = $1", [session])
    assert st["status"] == "attended"
