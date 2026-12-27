from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service.request_versions import mint_roster_version
from tests import world
from tests.api.people import on_the_phone, refusal


async def _full_session(api: httpx.AsyncClient, capacity: int = 1, price_cents: int = 4000, **changes) -> tuple[dict, dict, dict]:
    teacher = await world.coach("Admit Amy")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, capacity=capacity, priceCents=price_cents, methods=["venmo"], **changes)
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    ted = await world.player("Seated Ted")
    await world.booked(ted, rows[0]["id"], method="venmo")
    gus = await world.player("Gus Waits")
    mine = await on_the_phone(gus)
    joined = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": rows[0]["id"], "waitlistPlayerIds": [gus["playerId"]]}
    )
    assert joined.status_code == 201, joined.text[:200]
    assert joined.json()["waitlisted"], joined.text[:200]
    return teacher, rows[0], {"player": gus, "booking": joined.json()["waitlisted"][0]}


async def _lines(booking_id: str) -> list:
    return await db.db.query("SELECT body FROM messages WHERE event_key = $1", [f"admitted:{booking_id}:in"])


async def test_admit_posts_the_line(api: httpx.AsyncClient) -> None:
    teacher, _session, waiter = await _full_session(api)
    coach = await on_the_phone(teacher)
    done = await api.post(f"/v1/coach/bookings/{waiter['booking']['id']}/admit", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert done.status_code == 200, done.text[:300]
    bodies = await _lines(waiter["booking"]["id"])
    assert len(bodies) == 2
    assert bodies[0]["body"].startswith("Gus is in Clinic · ") and bodies[0]["body"].endswith(". $40 to pay.")
    assert " at " in bodies[0]["body"]


async def test_add_waiter_with_room_admits(api: httpx.AsyncClient) -> None:
    teacher, session, waiter = await _full_session(api)
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session["id"]])
    coach = await on_the_phone(teacher)
    made = await api.post(
        f"/v1/coach/sessions/{session['id']}/players",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={"playerId": waiter["player"]["playerId"]},
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["added"] == 1
    assert made.json()["results"][0]["status"] == "confirmed"
    [row] = await db.db.query("SELECT status, payment_status FROM bookings WHERE id = $1", [waiter["booking"]["id"]])
    assert (row["status"], row["payment_status"]) == ("confirmed", "due")
    assert len(await _lines(waiter["booking"]["id"])) == 2


async def test_add_waiter_full_asks_then_admits(api: httpx.AsyncClient) -> None:
    teacher, session, waiter = await _full_session(api)
    coach = await on_the_phone(teacher)
    version = mint_roster_version(session["id"], 1, 1)
    asked = await api.post(
        f"/v1/coach/sessions/{session['id']}/players",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={"playerId": waiter["player"]["playerId"], "version": version},
    )
    assert refusal(asked) == (409, "conflict", "class_full")
    assert asked.json()["error"]["details"]["wouldMake"] == 2
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [waiter["booking"]["id"]])
    assert row["status"] == "waitlisted"
    made = await api.post(
        f"/v1/coach/sessions/{session['id']}/players",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={"playerId": waiter["player"]["playerId"], "version": version, "allowOverLimit": True},
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["results"][0]["status"] == "confirmed"


async def test_add_waiter_twice_lines_once(api: httpx.AsyncClient) -> None:
    teacher, session, waiter = await _full_session(api)
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [session["id"]])
    coach = await on_the_phone(teacher)
    for _ in range(2):
        made = await api.post(
            f"/v1/coach/sessions/{session['id']}/players",
            headers={**coach, "Idempotency-Key": uuid4().hex},
            json={"playerId": waiter["player"]["playerId"]},
        )
        assert made.status_code == 201, made.text[:300]
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [waiter["booking"]["id"]])
    assert row["status"] == "confirmed"
    assert len(await _lines(waiter["booking"]["id"])) == 2


async def test_add_waiter_two_dates_splits(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Admit Al")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(
        teacher,
        capacity=1,
        priceCents=4000,
        methods=["venmo"],
        startDate=world.in_days(2),
        repeat_weekdays=sorted({world.weekday_in(2), world.weekday_in(9)}),
        end_date=world.in_days(9),
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    assert len(rows) == 2
    ted = await world.player("Seated Theo")
    await world.booked(ted, rows[0]["id"], method="venmo")
    await world.booked(ted, rows[1]["id"], method="venmo")
    gus = await world.player("Gus Mull")
    mine = await on_the_phone(gus)
    for r in rows:
        joined = await api.post(
            "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": r["id"], "waitlistPlayerIds": [gus["playerId"]]}
        )
        assert joined.status_code == 201, joined.text[:200]
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE session_id = $1 AND status = 'confirmed'", [rows[0]["id"]])
    coach = await on_the_phone(teacher)
    made = await api.post(
        f"/v1/coach/sessions/{rows[0]['id']}/players",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={"playerId": gus["playerId"], "allFuture": True},
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["added"] == 1
    got = {r["sessionId"]: r["status"] for r in made.json()["results"]}
    assert got == {rows[0]["id"]: "confirmed", rows[1]["id"]: "waitlisted"}
    full_one = next(r for r in made.json()["results"] if r["sessionId"] == rows[1]["id"])
    assert "still on the waitlist" in (full_one.get("message") or "")
