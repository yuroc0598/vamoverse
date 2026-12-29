import urllib.parse

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people


async def test_invite_only_and_clients_only_hide_from_strangers(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    invite = await world.lesson(teacher, visibility="invite")
    clients = await world.lesson(teacher, visibility="clients", startTime="08:00")
    opened = await world.lesson(teacher, startTime="12:00")
    invite_id = {"id": await people.session_id(invite["offering"]["id"])}
    clients_id = {"id": await people.session_id(clients["offering"]["id"])}
    open_id = {"id": await people.session_id(opened["offering"]["id"])}
    maya = await on_the_phone(await world.player("Maya Rao"))
    assert "invitation" in (await api.post("/v1/bookings", headers=maya, json={"sessionId": invite_id["id"]})).json()["error"]["message"]
    assert "already coaches" in (await api.post("/v1/bookings", headers=maya, json={"sessionId": clients_id["id"]})).json()["error"]["message"]
    assert (await api.post("/v1/bookings", headers=maya, json={"sessionId": open_id["id"]})).status_code == 201
    assert (await api.post("/v1/bookings", headers=maya, json={"sessionId": clients_id["id"]})).status_code == 201


async def test_cancelled_booking_lands_in_past_with_status(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    made = await world.lesson(teacher, kind="private", capacity=1)
    session = {"id": await people.session_id(made["offering"]["id"])}
    player = await world.player()
    phone = await on_the_phone(player)
    booked = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"]})
    booking_id = booked.json()["booking"]["id"]
    await api.post(f"/v1/bookings/{booking_id}/cancel", headers=phone, json={})
    past = await api.get("/v1/bookings", headers=phone, params={"scope": "past"})
    row = next(b for b in past.json()["items"] if b["id"] == booking_id)
    assert row["status"] == "cancelled"
    upcoming = await api.get("/v1/bookings", headers=phone, params={"scope": "upcoming"})
    assert booking_id not in [b["id"] for b in upcoming.json()["items"]]


async def test_coach_move_tells_players_and_cash_is_recorded(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    made = await world.lesson(teacher, priceCents=5000, methods=["cash"])
    session = {"id": await people.session_id(made["offering"]["id"])}
    player = await world.player()
    booked = await api.post("/v1/bookings", headers=await on_the_phone(player), json={"sessionId": session["id"], "method": "cash"})
    assert booked.json()["booking"]["paymentStatus"] == "due"
    [day] = await _db.db.query("SELECT ((starts_at AT TIME ZONE 'America/Los_Angeles')::date)::text AS day FROM sessions WHERE id = $1", [session["id"]])
    moved = await api.post(f"/v1/coach/sessions/{session['id']}/move", headers=coach, json={"date": day["day"], "startTime": "19:30"})
    assert (moved.json()["moved"], moved.json()["notified"]) == (True, 1)
    [kind] = await _db.db.query("SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'session.moved'", [player["userId"]])
    assert kind["kind"] == "session.moved"
    marked = await api.post(f"/v1/coach/bookings/{booked.json()['booking']['id']}/mark-paid", headers=coach, json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:200]
    [row] = await _db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [booked.json()["booking"]["id"]])
    assert row["payment_status"] == "paid_external"


async def test_blocked_pair_settles_reads_and_cancels_but_cannot_book(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    patched = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis", "takesCash": True})
    assert patched.status_code == 200, patched.text[:200]
    a = await world.lesson(teacher, kind="group", capacity=4, audience="all", priceCents=6000, methods=["venmo"], title="Group A")
    b = await world.lesson(teacher, kind="group", capacity=4, audience="all", priceCents=6000, methods=["venmo"], title="Group B")
    a_id = {"id": await people.session_id(a["offering"]["id"])}
    b_id = {"id": await people.session_id(b["offering"]["id"])}
    maya = await world.player("Maya Chen")
    phone = await on_the_phone(maya)
    booked = await api.post("/v1/bookings", headers=phone, json={"sessionId": a_id["id"], "method": "venmo"})
    booking_id = booked.json()["booking"]["id"]
    opened = await api.post("/v1/threads", headers=phone, json={"userId": teacher["userId"]})
    thread_id = opened.json()["threadId"]
    await api.post(f"/v1/threads/{thread_id}/messages", headers=phone, json={"body": "Hi coach"})
    blocked = await api.put(f"/v1/threads/{thread_id}/block", headers=coach)
    assert blocked.status_code == 204, blocked.text[:200]
    denied = await api.post("/v1/bookings", headers=phone, json={"sessionId": b_id["id"], "method": "venmo"})
    assert refusal(denied)[0:2] == (403, "forbidden"), denied.text[:200]
    assert denied.json()["error"]["details"] == {"reason": "blocked_pair"}
    sent = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=phone, json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    read = await api.get(f"/v1/threads/{thread_id}/messages", headers=phone)
    assert len(read.json()["messages"]) > 0
    cancelled = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=phone, json={})
    assert cancelled.json()["booking"]["status"] == "cancelled"


async def test_roster_and_crew_hide_contact_details(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach()
    made = await world.lesson(teacher)
    session = {"id": await people.session_id(made["offering"]["id"])}
    player = await world.player("Maya Chen")
    booked = await api.post("/v1/bookings", headers=await on_the_phone(player), json={"sessionId": session["id"]})
    assert booked.status_code == 201, booked.text[:200]
    roster = await api.get(f"/v1/coach/sessions/{session['id']}/roster", headers=coach)
    assert roster.status_code == 200, roster.text[:200]
    flat = str(roster.json())
    assert player["phone"] not in flat
    assert "example.com" not in flat
    crew = await api.get("/v1/coach/clients", headers=coach)
    assert crew.status_code == 200, crew.text[:200]
    assert player["phone"] not in str(crew.json())


async def test_booking_link_opens_only_for_its_owner(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    made = await world.lesson(teacher)
    session = {"id": await people.session_id(made["offering"]["id"])}
    maya = await world.player("Maya Rao")
    booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session["id"]})
    booking_id = booked.json()["booking"]["id"]
    token = urllib.parse.parse_qs(urllib.parse.urlsplit(booked.json()["manageUrl"]).query)["t"][0]
    assert await on_the_phone(maya) is not None
    stranger = await world.player("Sam Stranger")
    signed_out = await api.get(f"/v1/bookings/{booking_id}", headers={"X-Link-Token": token})
    assert refusal(signed_out)[0:2] == (401, "unauthorized"), signed_out.text[:200]
    denied = await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(stranger))
    assert refusal(denied)[0:2] in ((401, "unauthorized"), (403, "forbidden"), (404, "not_found")), denied.text[:200]
    other = await api.get(f"/v1/bookings/{booking_id}", headers={**(await on_the_phone(stranger)), "X-Link-Token": token})
    assert other.json()["error"]["details"]["reason"] == "booking_other_account"
    forged = await api.get(f"/v1/bookings/{booking_id}", headers={**(await on_the_phone(stranger)), "X-Link-Token": "forged"})
    assert refusal(forged)[0:2] == (404, "not_found"), forged.text[:200]
    cancelled = await api.post(f"/v1/bookings/{booking_id}/cancel", headers={**(await on_the_phone(stranger)), "X-Link-Token": token}, json={})
    assert cancelled.json()["error"]["details"]["reason"] == "booking_other_account"
    mine = await api.post(f"/v1/bookings/{booking_id}/cancel", headers=await on_the_phone(maya), json={})
    assert mine.json()["booking"]["status"] == "cancelled"
