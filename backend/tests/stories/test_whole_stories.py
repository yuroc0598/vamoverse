from __future__ import annotations

import re
from datetime import date, timedelta
from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as _people


def _day(n: int) -> str:
    return (date.fromisoformat(world.today()) + timedelta(days=n)).isoformat()


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera", juniors: bool = False) -> tuple[dict, dict]:
    teacher, coach = await _people.coach(name)
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    return teacher, coach


async def test_camp_link_signup_two_kids_venmo_order_paid(api: httpx.AsyncClient) -> None:
    _teacher, team = await _coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=team,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "capacity": 10,
            "audience": "juniors",
            "schedule": {"startDate": _day(14), "endDate": _day(16), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["venmo"],
            "options": [{"label": "All days", "priceCents": 24000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=team, json={})).status_code in (200, 201)
    assert (await api.get(f"/v1/events/{event_id}")).json()["event"]["title"] == "Winter Junior Camp"
    dave = await world.player("Dave Kim")
    [mia, leo] = await _people.kids(dave, ("Mia Kim", "Leo Kim"))
    option_id = (await api.get(f"/v1/host/events/{event_id}", headers=team)).json()["options"][0]["id"]
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**(await on_the_phone(dave)), "Idempotency-Key": "flow-f2-camp"},
        json={
            "optionId": option_id,
            "photoConsent": True,
            "method": "venmo",
            "entries": [{"playerId": mia["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
        },
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    order_id = signed.json()["order"]["id"]
    assert (
        await api.post(f"/v1/orders/{order_id}/mark-sent", headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    ).status_code == 200
    todo = await api.get("/v1/todo", headers=team)
    assert any(c["kind"] == "claim" and c["badge"] for c in todo.json()["cards"])
    assert (await api.post(f"/v1/orders/{order_id}/mark-paid", headers={**team, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})).status_code == 200
    regs = await _db.db.query("SELECT status, payment_status AS ps FROM event_registrations WHERE event_id = $1", [event_id])
    assert [(r["status"], r["ps"]) for r in regs] == [("confirmed", "paid_external"), ("confirmed", "paid_external")]


async def test_coach_calendar_pay_and_summary(api: httpx.AsyncClient) -> None:
    teacher, team = await _coach(api)
    bea_teacher, _bea_team = await _people.coach("Bea Lopez")
    await _db.db.query("UPDATE providers SET venmo_handle = 'bea-tennis' WHERE id = $1", [bea_teacher["providerId"]])
    teach = await world.lesson(teacher, kind="private", title="Alex teaching", capacity=1, priceCents=9000, methods=["venmo"])
    teach_id = await _people.session_id(teach["offering"]["id"])
    maya = await world.player("Maya Chen")
    assert (
        await api.post("/v1/bookings", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"sessionId": teach_id, "method": "venmo"})
    ).status_code == 201
    own = await world.lesson(bea_teacher, kind="private", title="Bea private", capacity=1, priceCents=8000, methods=["venmo"])
    own_id = await _people.session_id(own["offering"]["id"])
    kids = await world.lesson(bea_teacher, title="Bea juniors", audience="juniors", capacity=6, priceCents=3000, methods=["venmo"])
    kids_id = await _people.session_id(kids["offering"]["id"])
    await _db.db.query("UPDATE players SET tier = 'advanced' WHERE user_id = $1", [teacher["userId"]])
    assert (await api.post("/v1/bookings", headers={**team, "Idempotency-Key": uuid4().hex}, json={"sessionId": own_id, "method": "venmo"})).status_code == 201
    [mia] = await _people.kids(teacher, ("Mia Rivera",))
    assert (
        await api.post(
            "/v1/bookings", headers={**team, "Idempotency-Key": uuid4().hex}, json={"sessionId": kids_id, "playerIds": [mia["id"]], "method": "venmo"}
        )
    ).status_code == 201
    week = await api.get("/v1/calendar", headers=team, params={"from": _day(0), "to": _day(7)})
    assert week.status_code == 200, week.text[:200]
    for sid in (teach_id, own_id, kids_id):
        assert sid in week.text
    to_pay = await api.get("/v1/payments/to-pay", headers=team)
    assert sorted(i["amountCents"] for i in to_pay.json()["items"]) == [3000, 8000]
    summary = await api.get("/v1/coach/money/summary", headers=team)
    assert "$90" in summary.text


async def test_hitter_found_and_booked(api: httpx.AsyncClient) -> None:
    alex_teacher, _alex_team = await _coach(api)
    sam_teacher, _sam_team = await _people.coach("Sam Okafor")
    await _db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [sam_teacher["providerId"]])
    await _db.db.query("UPDATE providers SET venmo_handle = 'sam-hits' WHERE id = $1", [sam_teacher["providerId"]])
    hit = await world.lesson(sam_teacher, kind="hitting", title="Hitting", capacity=1, priceCents=5000, methods=["venmo"])
    hit_id = await _people.session_id(hit["offering"]["id"])
    lesson = await world.lesson(alex_teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["venmo"])
    lesson_id = await _people.session_id(lesson["offering"]["id"])
    maya = await world.player("Maya Chen")
    found = await api.get("/v1/search", headers=await on_the_phone(maya), params={"what": "hitting"})
    assert found.status_code == 200, found.text[:300]
    assert [p for p in found.json()["people"] if p["name"] == "Sam Okafor" and "Paid hitter" in p["roleLabel"]]
    maya2 = await world.player("Maya Deux")
    assert (
        await api.post("/v1/bookings", headers={**(await on_the_phone(maya2)), "Idempotency-Key": uuid4().hex}, json={"sessionId": hit_id, "method": "venmo"})
    ).status_code == 201
    sam_team = await on_the_phone(sam_teacher)
    assert (await api.put("/v1/me/level", headers=sam_team, json={"playsTennis": True, "level": {"tier": "advanced"}})).status_code == 200
    assert (
        await api.post("/v1/bookings", headers={**sam_team, "Idempotency-Key": uuid4().hex}, json={"sessionId": lesson_id, "method": "venmo"})
    ).status_code == 201
    week = await api.get("/v1/calendar", headers=sam_team, params={"from": _day(0), "to": _day(7)})
    assert hit_id in week.text and lesson_id in week.text
    me = await api.get("/v1/auth/session", headers=sam_team)
    assert [t["key"] for t in me.json()["tabs"]] == ["calendar", "chat", "find", "me"]


async def test_every_notification_opens_a_specific_item(api: httpx.AsyncClient) -> None:
    teacher, team = await _coach(api)
    group = await world.lesson(teacher, title="Adult Group", capacity=6, priceCents=3000, methods=["venmo"])
    session = await _people.session_id(group["offering"]["id"])
    maya = await world.player("Maya Chen")
    mine = await on_the_phone(maya)
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "venmo"})
    bid = made.json()["booking"]["id"]
    assert (await api.post(f"/v1/bookings/{bid}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})).status_code == 200
    start = await api.post("/v1/threads", headers=team, json={"offeringId": group["offering"]["id"]})
    assert start.status_code in (200, 201), start.text[:200]
    assert (await api.post(f"/v1/threads/{start.json()['threadId']}/messages", headers=team, json={"body": "Bring water"})).status_code == 201
    solo = await world.lesson(teacher, kind="private", title="Private", capacity=1, priceCents=9000, methods=["venmo"], startDate=_day(5), startTime="07:00")
    [solo_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    assert solo_player
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '26 hours' WHERE offering_id = $1", [solo["offering"]["id"]])
    assert (
        await api.post(f"/v1/coach/sessions/{session}/cancel", headers={**team, "Idempotency-Key": uuid4().hex}, json={"reason": "Courts closed"})
    ).status_code == 200
    links = await _db.db.query("SELECT kind, link FROM notifications WHERE user_id = ANY($1)", [[maya["userId"], teacher["userId"]]])
    assert len(links) > 3

    for note in links:
        assert re.match(r"^/(b|messages|r|e|s|sessions|events)/[a-z]{3}_[0-9a-f]+", note["link"] or ""), (note["kind"], note["link"])
