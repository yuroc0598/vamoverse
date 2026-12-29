from __future__ import annotations

import asyncio
from uuid import uuid4

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.people import add_once, instant_of, open_coach_availability, read_walls, slot, wall


async def test_non_utc_zone_ninety_minute_starts_on_hour(api: httpx.AsyncClient) -> None:
    zone = "America/New_York"
    teacher, _, slug, day = await open_coach_availability(api, zone=zone, start="09:30", end="14:00")
    await _db.db.query("UPDATE providers SET private_minutes = 90 WHERE id = $1", [teacher["providerId"]])
    got = await api.get(f"/v1/coaches/{slug}/open-times", params={"role": "private", "days": 1, "from": day})
    assert got.status_code == 200, got.text[:200]
    slots = got.json()["days"][0]["slots"]
    assert [wall(s["startsAt"], zone) for s in slots] == ["10:00", "11:00", "12:00"]
    assert [wall(s["endsAt"], zone) for s in slots] == ["11:30", "12:30", "13:30"]


async def test_read_removes_booked_blocked_and_respects_gap(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Alex")
    coach = await on_the_phone(teacher)
    await _db.db.query(
        "UPDATE providers SET safety_status = 'verified', private_minutes = 60, rate_private_cents = 9000 WHERE id = $1", [teacher["providerId"]]
    )
    await _db.db.query("DELETE FROM provider_hours WHERE provider_id = $1", [teacher["providerId"]])
    court = await api.post("/v1/coach/courts", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"name": "Acorn Park"})
    assert court.status_code in (200, 201), court.text[:200]
    [found] = await _db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    slug, day = found["slug"], world.in_days(3)
    await add_once(api, coach, day, "09:00", "11:00", "America/Los_Angeles")
    await add_once(api, coach, day, "12:00", "13:00", "America/Los_Angeles")
    listed = await api.get("/v1/coach/availability", headers=coach, params={"from": day, "to": day})
    gap = await api.put("/v1/coach/lesson-gap", headers=coach, json={"gapMinutes": 30, "revision": listed.json()["revision"]})
    assert gap.status_code == 200, gap.text[:200]
    listed = await api.get("/v1/coach/availability", headers=coach, params={"from": day, "to": day})
    blocked = await api.post(
        "/v1/coach/availability-blocks",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={
            "date": day,
            "startsAt": instant_of(day, "11:00"),
            "endsAt": instant_of(day, "12:00"),
            "recurrence": "once",
            "revision": listed.json()["revision"],
        },
    )
    assert blocked.status_code == 201, blocked.text[:300]
    assert await read_walls(api, slug, day, viewer=await on_the_phone(await world.player("Maya"))) == ["09:00"]


async def test_for_player_id_managed_and_junior_safety(api: httpx.AsyncClient) -> None:
    teacher, _, slug, day = await open_coach_availability(api)
    dave = await world.player("Dave Kim")
    kid = await world.junior(dave, "Mia Kim", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    stranger = await on_the_phone(await world.player("Stranger"))
    denied = await api.get(f"/v1/coaches/{slug}/open-times", headers=stranger, params={"role": "private", "days": 1, "from": day, "forPlayerId": kid["id"]})
    assert refusal(denied)[0] == 403, denied.text[:200]
    ok = await api.get(
        f"/v1/coaches/{slug}/open-times", headers=await on_the_phone(dave), params={"role": "private", "days": 1, "from": day, "forPlayerId": kid["id"]}
    )
    assert ok.json()["canBook"] == {"ok": True, "reason": None}
    await _db.db.query("UPDATE providers SET safety_status = 'none' WHERE id = $1", [teacher["providerId"]])
    gated = await api.get(
        f"/v1/coaches/{slug}/open-times", headers=await on_the_phone(dave), params={"role": "private", "days": 1, "from": day, "forPlayerId": kid["id"]}
    )
    assert gated.json()["canBook"] == {"ok": False, "reason": "unavailable"}


async def test_credit_spent_returned_and_not_with_method(api: httpx.AsyncClient) -> None:
    _teacher, coach, slug, day = await open_coach_availability(api)
    pack = await api.post(
        "/v1/coach/packages",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={"name": "5 privates", "credits": 5, "priceCents": 40000, "durationMinutes": 60, "kinds": ["private"]},
    )
    assert pack.status_code == 201, pack.text[:300]
    maya = await world.player("Maya")
    mine = await on_the_phone(maya)
    bought = await api.post(f"/v1/packages/{pack.json()['id']}/purchases", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:300]
    [purchase] = (await api.get("/v1/package-purchases", headers=mine)).json()["items"]
    paid = await api.post(f"/v1/coach/package-purchases/{purchase['id']}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert paid.status_code == 200, paid.text[:200]

    async def used() -> int:
        [credit] = (await api.get("/v1/credits", headers=mine)).json()["items"]
        return credit["creditsUsed"]

    token = (await slot(api, slug, day, "09:00", viewer=mine))["slotToken"]
    both = await api.post(
        "/v1/open-times/book", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "useCredit": True, "method": "venmo"}
    )
    assert refusal(both)[0:3] == (400, "bad_request", "prepaid_with_method"), both.text[:200]
    done = await api.post("/v1/open-times/book", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "useCredit": True})
    assert done.status_code == 201, done.text[:300]
    assert done.json()["booking"]["paymentStatus"] == "credit"
    assert await used() == 1
    gone = await api.post(f"/v1/bookings/{done.json()['booking']['id']}/cancel", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert gone.status_code == 200, gone.text[:200]
    assert await used() == 0


async def test_coach_cancel_and_expired_hold_reopen(api: httpx.AsyncClient) -> None:
    _teacher, coach, slug, day = await open_coach_availability(api)
    maya = await world.player("Maya")
    mine = await on_the_phone(maya)
    first = await api.post(
        "/v1/open-times/book",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={"slotToken": (await slot(api, slug, day, "09:00", viewer=mine))["slotToken"], "method": "venmo"},
    )
    assert first.status_code == 201, first.text[:300]
    [booking] = await _db.db.query("SELECT session_id FROM bookings WHERE id = $1", [first.json()["booking"]["id"]])
    cancelled = await api.post(f"/v1/coach/sessions/{booking['session_id']}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reason": "Rain"})
    assert cancelled.status_code == 200, cancelled.text[:200]
    assert "09:00" in await read_walls(api, slug, day, viewer=mine)
    sam = await on_the_phone(await world.player("Sam"))
    held = await api.post(
        "/v1/open-times/book",
        headers={**sam, "Idempotency-Key": uuid4().hex},
        json={"slotToken": (await slot(api, slug, day, "11:00", viewer=sam))["slotToken"], "method": "card"},
    )
    assert held.status_code == 201, held.text[:300]
    assert held.json()["booking"]["status"] == "held"
    assert "11:00" not in await read_walls(api, slug, day, viewer=sam)
    await _db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [held.json()["booking"]["id"]])
    swept = await api.get("/v1/bookings", headers=sam)
    assert swept.status_code == 200, swept.text[:200]
    assert "11:00" in await read_walls(api, slug, day, viewer=sam)
    [status] = await _db.db.query("SELECT status FROM sessions WHERE starts_at = $1", [instant_of(day, "11:00")])
    assert status["status"] == "cancelled"


async def test_let_go_held_reopens_the_hour(api: httpx.AsyncClient) -> None:
    _, _, slug, day = await open_coach_availability(api)
    sam = await on_the_phone(await world.player("Sam"))
    held = await api.post(
        "/v1/open-times/book",
        headers={**sam, "Idempotency-Key": uuid4().hex},
        json={"slotToken": (await slot(api, slug, day, "12:00", viewer=sam))["slotToken"], "method": "card"},
    )
    assert held.json()["booking"]["status"] == "held"
    let_go = await api.post(f"/v1/bookings/{held.json()['booking']['id']}/release-checkout", headers={**sam, "Idempotency-Key": uuid4().hex}, json={})
    assert let_go.status_code == 200, let_go.text[:200]
    assert "12:00" in await read_walls(api, slug, day, viewer=sam)


async def test_cancel_leaves_ordinary_session_and_live_booking(api: httpx.AsyncClient) -> None:
    teacher, _, slug, day = await open_coach_availability(api)
    maya = await world.player("Maya")
    mine = (await slot(api, slug, day, "09:00", viewer=await on_the_phone(maya)))["slotToken"]
    first = await api.post(
        "/v1/open-times/book", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"slotToken": mine, "method": "venmo"}
    )
    assert first.status_code == 201, first.text[:300]
    plain = await world.lesson(
        teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["venmo"], startDate=day, startTime="12:00", durationMinutes=60
    )
    sam = await world.player("Sam")
    other = await api.post(
        "/v1/open-times/book",
        headers={**(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex},
        json={"slotToken": (await slot(api, slug, day, "10:00", viewer=await on_the_phone(sam)))["slotToken"], "method": "venmo"},
    )
    assert other.status_code == 201, other.text[:300]
    gone = await api.post(
        f"/v1/bookings/{other.json()['booking']['id']}/cancel", headers={**(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex}, json={}
    )
    assert gone.status_code == 200, gone.text[:200]
    [row] = await _db.db.query("SELECT status FROM sessions WHERE offering_id = $1", [plain["offering"]["id"]])
    assert row["status"] == "scheduled"
    [mine_row] = await _db.db.query(
        "SELECT b.status, s.status AS sstatus FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1", [first.json()["booking"]["id"]]
    )
    assert (mine_row["status"], mine_row["sstatus"]) == ("confirmed", "scheduled")
    assert "12:00" not in await read_walls(api, slug, day, viewer=await on_the_phone(maya))
    before = await _db.db.query("SELECT id, status FROM sessions ORDER BY id")
    await api.get(f"/v1/coaches/{slug}/open-times", params={"role": "private", "days": 1, "from": day})
    assert await _db.db.query("SELECT id, status FROM sessions ORDER BY id") == before


async def test_changed_safety_refuses_junior_booking(api: httpx.AsyncClient) -> None:
    teacher, _, slug, day = await open_coach_availability(api)
    dave = await world.player("Dave Kim")
    kid = await world.junior(dave, "Mia Kim", 2016)
    await _db.db.query("UPDATE players SET ntrp = 3.0 WHERE id = $1", [kid["id"]])
    kid_token = (await slot(api, slug, day, "10:00", viewer=await on_the_phone(dave), forPlayerId=kid["id"]))["slotToken"]
    await _db.db.query("UPDATE providers SET safety_status = 'none' WHERE id = $1", [teacher["providerId"]])
    junior = await api.post(
        "/v1/open-times/book",
        headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"slotToken": kid_token, "playerId": kid["id"], "method": "venmo"},
    )
    assert refusal(junior)[0:3] == (403, "forbidden", "safety_required"), junior.text[:200]
    assert junior.json()["error"]["message"] == "Coach can’t teach players under 18 yet."
    for table in ("offerings", "bookings"):
        [n] = await _db.db.query(f"SELECT count(*)::int AS n FROM {table}")
        assert n["n"] == 0, table


async def test_many_players_one_hour_one_win(api: httpx.AsyncClient) -> None:
    for _ in range(2):
        teacher, _, slug, day = await open_coach_availability(api)
        players = [await on_the_phone(await world.player(f"Player {n}")) for n in ("A", "B", "C", "D", "E")]
        token = (await slot(api, slug, day, "10:00"))["slotToken"]

        async def claim(viewer: dict, token: str = token) -> httpx.Response:
            return await api.post("/v1/open-times/book", headers={**viewer, "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "method": "venmo"})

        results = await asyncio.gather(*[claim(viewer) for viewer in players])
        assert sum(1 for r in results if r.status_code == 201) == 1
        for lost in (r for r in results if r.status_code != 201):
            assert refusal(lost)[0:3] == (409, "conflict", "time_unavailable"), lost.text[:200]
        [live] = await _db.db.query(
            "SELECT count(*)::int AS n FROM sessions s JOIN offerings o ON o.id = s.offering_id"
            " WHERE s.status = 'scheduled' AND s.starts_at = $1 AND o.provider_id = $2",
            [instant_of(day, "10:00"), teacher["providerId"]],
        )
        assert live["n"] == 1
        [count] = await _db.db.query(
            "SELECT count(*)::int AS n FROM bookings b JOIN sessions s ON s.id = b.session_id"
            " JOIN offerings o ON o.id = s.offering_id WHERE o.provider_id = $1",
            [teacher["providerId"]],
        )
        assert count["n"] == 1


async def test_race_coach_create_never_two_live(api: httpx.AsyncClient) -> None:
    for _ in range(2):
        _teacher, coach, slug, day = await open_coach_availability(api)
        maya = await on_the_phone(await world.player("Maya"))
        token = (await slot(api, slug, day, "12:00", viewer=maya))["slotToken"]
        clinic = api.post(
            "/v1/offerings",
            headers={**coach, "Idempotency-Key": uuid4().hex},
            json={
                "kind": "group",
                "title": "Clinic",
                "capacity": 4,
                "priceCents": 0,
                "methods": [],
                "startDate": day,
                "startTime": "12:00",
                "durationMinutes": 60,
            },
        )
        book = api.post("/v1/open-times/book", headers={**maya, "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "method": "venmo"})
        mine, theirs = await asyncio.gather(book, clinic)
        [live] = await _db.db.query(
            "SELECT count(*)::int AS n FROM sessions s JOIN offerings o ON o.id = s.offering_id"
            " WHERE s.status = 'scheduled' AND s.starts_at = $1 AND o.provider_id = $2",
            [instant_of(day, "12:00"), _teacher["providerId"]],
        )
        assert live["n"] <= 1
        assert (1 if mine.status_code == 201 else 0) + (1 if theirs.status_code == 201 else 0) == 1


async def test_race_cancel_stays_consistent(api: httpx.AsyncClient) -> None:
    _, coach, slug, day = await open_coach_availability(api)
    maya = await world.player("Maya")
    first = await api.post(
        "/v1/open-times/book",
        headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"slotToken": (await slot(api, slug, day, "09:00"))["slotToken"], "method": "venmo"},
    )
    assert first.status_code == 201, first.text[:300]
    [booking] = await _db.db.query("SELECT session_id FROM bookings WHERE id = $1", [first.json()["booking"]["id"]])
    stale = (await slot(api, slug, day, "10:00"))["slotToken"]
    await api.post(f"/v1/bookings/{first.json()['booking']['id']}/cancel", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={})
    sam = await on_the_phone(await world.player("Sam"))
    race = api.post("/v1/open-times/book", headers={**sam, "Idempotency-Key": uuid4().hex}, json={"slotToken": stale, "method": "venmo"})
    cancel = api.post(f"/v1/coach/sessions/{booking['session_id']}/cancel", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"reason": "Rain"})
    won, _ = await asyncio.gather(race, cancel)
    assert won.status_code == 201, won.text[:300]
    for at, want in (("09:00", 0), ("10:00", 1)):
        [live] = await _db.db.query("SELECT count(*)::int AS n FROM sessions WHERE status = 'scheduled' AND starts_at = $1", [instant_of(day, at)])
        assert live["n"] == want, at


async def test_cancel_and_new_claim_together_leave_one_live(api: httpx.AsyncClient) -> None:
    _, _, slug, day = await open_coach_availability(api)
    maya = await world.player("Maya")
    first = await api.post(
        "/v1/open-times/book",
        headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex},
        json={"slotToken": (await slot(api, slug, day, "10:00"))["slotToken"], "method": "venmo"},
    )
    assert first.status_code == 201, first.text[:300]
    sam = await on_the_phone(await world.player("Sam"))
    other = (await slot(api, slug, day, "12:00", viewer=sam))["slotToken"]
    cancel = api.post(f"/v1/bookings/{first.json()['booking']['id']}/cancel", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={})
    claim = api.post("/v1/open-times/book", headers={**sam, "Idempotency-Key": uuid4().hex}, json={"slotToken": other, "method": "venmo"})
    left, booked = await asyncio.gather(cancel, claim)
    assert left.status_code == 200 and booked.status_code == 201, (left.text[:200], booked.text[:200])
    [live] = await _db.db.query(
        "SELECT count(*)::int AS n FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.status = 'scheduled' AND b.status IN ('confirmed', 'held')"
    )
    assert live["n"] == 1


async def test_changed_court_is_neutral_time_unavailable(api: httpx.AsyncClient) -> None:
    _, _, slug, day = await open_coach_availability(api)
    maya = await on_the_phone(await world.player("Maya"))
    token = (await slot(api, slug, day, "10:00", viewer=maya))["slotToken"]
    await _db.db.query("DELETE FROM courts")
    lost = await api.post("/v1/open-times/book", headers={**maya, "Idempotency-Key": uuid4().hex}, json={"slotToken": token, "method": "venmo"})
    assert refusal(lost)[0:3] == (409, "conflict", "time_unavailable"), lost.text[:200]
    for table in ("offerings", "bookings"):
        [n] = await _db.db.query(f"SELECT count(*)::int AS n FROM {table}")
        assert n["n"] == 0, table
